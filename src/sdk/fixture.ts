/**
 * FIXTURE transport — an in-memory model of the v4.0 state machine so the UI
 * can run end to end without a deployment. It is NOT the contract and holds no
 * value. Every screen that uses it must say so. It is pinned to the real
 * contract source by tests/fixture-parity.test.ts, which runs one scripted
 * lifecycle through both and compares bonds, accounting and payouts.
 *
 * Controls that exist only here (clock, verdict) are on `FixtureWorld`, never
 * on `Transport`, so product code cannot depend on them.
 */
import {
  BPS, DECAY_DEN, DECAY_NUM, PREMIUM_CAP_BPS, SCALE, durationLoadBps, lossRateBps,
  premiumBps, quantiseRisk,
} from "../core/pricing.ts";
import { originAdmits } from "./evidence.ts";
import { TransportError, type Transport, type TxResult, type WriteOptions } from "./types.ts";

export const FIXTURE_VERSION = "genbonds-v4.0.0-collateral-only";
const HOUR = 3600;
const APPEAL_WINDOW_S = 24 * HOUR;
const MAX_ATTEMPTS = 2;
const MIN_FACE = 10n ** 15n;
const MIN_WORK_S = HOUR;

interface FBond {
  id: number; taskRef: string; principal: string; agent: string; face: bigint; premium: bigint;
  premiumBps: number; lossBps: number; riskMult: number; deadline: number; state: number;
  accepted: number; terms: string; criteria: string; url: string; hash: string; submittedAt: number;
  attempts: number; verdict: number; cause: string; note: string; verdictAt: number; finalAt: number;
}
interface FRec { wf: number; wh: number; bound: number; faceBonded: bigint; lost: bigint; live: bigint; principals: Set<string> }

export type VerdictScript = { verdict: "honored" | "breached" | "indeterminate"; cause: string };

export class FixtureWorld {
  now = Math.floor(Date.now() / 1000);
  paused = false;
  readonly host = "https://artifacts.example";
  readonly treasury = "0x00000000000000000000000000000000000000f1";
  /** What the simulated validators will say next. Fixture-only control. */
  script: VerdictScript = { verdict: "honored", cause: "none" };
  riskMult = 150;
  bonds = new Map<number, FBond>();
  records = new Map<string, FRec>();
  claimable = new Map<string, bigint>();
  locked = 0n; unearned = 0n; earned = 0n; withdrawn = 0n; balance = 0n;
  nextId = 1;
  transfers: Array<{ to: string; amount: bigint }> = [];

  advance(seconds: number) { this.now += seconds; }
  transport(account: string | null): Transport { return new FixtureTransport(this, account); }
  rec(a: string): FRec {
    const k = a.toLowerCase();
    let r = this.records.get(k);
    if (!r) { r = { wf: 0, wh: 0, bound: 0, faceBonded: 0n, lost: 0n, live: 0n, principals: new Set() }; this.records.set(k, r); }
    return r;
  }
  credit(a: string, v: bigint) {
    if (v <= 0n) return;
    const k = a.toLowerCase();
    this.claimable.set(k, (this.claimable.get(k) ?? 0n) + v);
  }
  claimableTotal(): bigint { let t = 0n; for (const v of this.claimable.values()) t += v; return t; }
}

function canonicalTerms(w: FixtureWorld, b: FBond): string {
  const o: Record<string, unknown> = {
    agent: b.agent, appeal_window_s: APPEAL_WINDOW_S, chain_id: "fixture", collateral: b.face.toString(),
    contract: "fixture", contract_version: FIXTURE_VERSION, criteria: b.criteria, deadline: b.deadline,
    evidence_format: "url+sha256", face_value: b.face.toString(), max_attempts: MAX_ATTEMPTS,
    premium: b.premium.toString(), premium_bps: b.premiumBps, principal: b.principal, risk_mult: b.riskMult,
    task_id: b.id, task_ref: b.taskRef,
  };
  void w;
  return JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));
}

const fail = (m: string): never => { throw new TransportError(m); };

class FixtureTransport implements Transport {
  readonly account: string | null;
  #w: FixtureWorld;
  constructor(w: FixtureWorld, account: string | null) { this.#w = w; this.account = account; }

  async read(method: string, args: unknown[]): Promise<string> {
    const r = this.#run(method, args, 0n, this.account ?? "0x0");
    return typeof r === "string" ? r : JSON.stringify(r);
  }
  async write(method: string, args: unknown[], opts: WriteOptions = {}): Promise<TxResult<unknown>> {
    if (!this.account) fail("no signing account");
    const w = this.#w;
    const snap = structuredCloneWorld(w);
    try {
      const value = opts.value ?? 0n;
      w.balance += value;
      return { value: this.#run(method, args, value, this.account!) };
    } catch (e) {
      restoreWorld(w, snap); // failed tx reverts state and value, like the contract
      throw e;
    }
  }

  #bond(id: unknown): FBond { const b = this.#w.bonds.get(Number(id)); return b ?? fail("unknown bond"); }
  #bondJson(b: FBond) {
    return {
      id: b.id, task_ref: b.taskRef, principal: b.principal, agent: b.agent, face_value: b.face.toString(),
      collateral: b.face.toString(), premium: b.premium.toString(), premium_bps: b.premiumBps, loss_rate_bps: b.lossBps,
      risk_mult: b.riskMult, deadline: b.deadline, state: b.state, accepted: b.accepted, criteria: b.criteria,
      artifact_url: b.url, evidence_hash: b.hash, submitted_at: b.submittedAt, attempts: b.attempts,
      verdict: b.verdict, cause: b.cause, note: b.note, verdict_at: b.verdictAt,
      appeal_window_ends: b.verdictAt > 0 ? b.verdictAt + APPEAL_WINDOW_S : 0, final_at: b.finalAt,
    };
  }
  #lossFor(agent: string): number { const r = this.#w.rec(agent); return lossRateBps(r.wf, r.wh); }

  #run(method: string, a: unknown[], value: bigint, sender: string): unknown {
    const w = this.#w;
    const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
    const running = () => { if (w.paused) fail("paused: new risk and adjudication are halted"); };
    switch (method) {
      case "status":
        return { version: FIXTURE_VERSION, paused: w.paused ? 1 : 0, resume_requested: 0, resume_after: 0, resume_note: "",
          pool_backed_enabled: false, trusted_evidence_host: w.host, total_bonds: w.nextId - 1 };
      case "accounting": {
        const liab = w.locked + w.unearned + w.claimableTotal();
        return { locked_collateral: w.locked.toString(), unearned_premium: w.unearned.toString(),
          claimable_total: w.claimableTotal().toString(), premiums_earned: w.earned.toString(),
          withdrawn_total: w.withdrawn.toString(), liabilities: liab.toString(), balance: w.balance.toString(),
          residue: (w.balance - liab).toString() };
      }
      case "claimable_of": return (w.claimable.get(String(a[0]).toLowerCase()) ?? 0n).toString();
      case "price_of_trust": {
        const r = w.rec(String(a[0])); const loss = lossRateBps(r.wf, r.wh);
        return { agent: a[0], loss_rate_bps: loss, base_premium_bps: premiumBps(loss, 0, 0, 100), collateral_bps: BPS,
          effective_settlements: Math.floor((r.wf + r.wh) / SCALE), bonds_bound: r.bound, face_bonded: r.faceBonded.toString(),
          collateral_lost: r.lost.toString(), live_exposure: r.live.toString(), distinct_principals: r.principals.size,
          evidenced: Math.floor((r.wf + r.wh) / SCALE) > 0 };
      }
      case "quote": {
        const face = BigInt(String(a[1])); const loss = this.#lossFor(String(a[0]));
        const dur = durationLoadBps(Number(a[2])); const mult = quantiseRisk(Number(a[3]));
        const pb = premiumBps(loss, dur, 0, mult);
        return { loss_rate_bps: loss, duration_load_bps: dur, concentration_load_bps: 0, risk_mult: mult, premium_bps: pb,
          premium: ((face * BigInt(pb)) / BigInt(BPS)).toString(), collateral_bps: BPS, collateral: face.toString(),
          pool_exposure: "0", declinable: pb >= PREMIUM_CAP_BPS, bindable: pb < PREMIUM_CAP_BPS && face >= MIN_FACE,
          pool_backed_enabled: false };
      }
      case "get_bond": { const b = w.bonds.get(Number(a[0])); return b ? this.#bondJson(b) : { error: "unknown bond" }; }
      case "get_terms": return this.#bond(a[0]).terms;
      case "book": {
        const limit = Math.min(Number(a[1]), 50); const cursor = Number(a[0]);
        const items: unknown[] = []; let top = w.nextId - 1 - cursor;
        while (top >= 1 && items.length < limit) { const b = w.bonds.get(top); if (b) items.push(this.#bondJson(b)); top--; }
        return { bonds: items, next_cursor: cursor + items.length, exhausted: top < 1 };
      }
      case "propose": {
        running();
        const [agent, taskRef, criteria, faceStr, deadline] = a as [string, string, string, string, number];
        if (same(agent, sender)) fail("principal and agent must be different accounts");
        const face = BigInt(faceStr);
        if (face < MIN_FACE) fail("face value below minimum");
        if (taskRef.trim().length < 1 || taskRef.length > 64) fail("task_ref must be 1..64 characters");
        if (criteria.trim().length < 40 || criteria.length > 2000) fail("acceptance criteria must be 40..2000 characters");
        const horizon = deadline - w.now;
        if (horizon < MIN_WORK_S * 2 || horizon > 30 * 24 * HOUR) fail("deadline must be between 2 hours and 30 days away");
        const hours = Math.floor((horizon + 3599) / 3600);
        const loss = this.#lossFor(agent);
        const mult = quantiseRisk(w.riskMult);
        const pb = premiumBps(loss, durationLoadBps(hours), 0, mult);
        if (pb >= PREMIUM_CAP_BPS) fail("declined: risk exceeds appetite");
        const premium = (face * BigInt(pb)) / BigInt(BPS);
        const b: FBond = { id: w.nextId++, taskRef, principal: sender, agent, face, premium, premiumBps: pb, lossBps: loss,
          riskMult: mult, deadline, state: 0, accepted: 0, terms: "", criteria, url: "", hash: "", submittedAt: 0,
          attempts: 0, verdict: 0, cause: "none", note: "", verdictAt: 0, finalAt: 0 };
        b.terms = canonicalTerms(w, b); w.bonds.set(b.id, b); return b.id;
      }
      case "accept": {
        running(); const b = this.#bond(a[0]);
        if (b.state !== 0) fail("bond is not open for acceptance");
        if (!same(sender, b.agent)) fail("only the named agent can accept");
        if (a[1] !== b.terms) fail("terms differ from the proposal");
        b.accepted = 1; b.state = 1; return null;
      }
      case "cancel": {
        const b = this.#bond(a[0]);
        if (b.state !== 0 && b.state !== 1) fail("bond is already funded or closed");
        if (!same(sender, b.principal) && !same(sender, b.agent) && w.now <= b.deadline) fail("only a party can cancel before the deadline");
        b.state = 8; b.finalAt = w.now; return null;
      }
      case "fund": {
        running(); const b = this.#bond(a[0]);
        if (b.state !== 1) fail("bond is not accepted");
        if (!same(sender, b.agent)) fail("only the named agent can fund");
        if (value !== b.face + b.premium) fail("value must equal face value plus premium exactly");
        if (w.now > b.deadline - MIN_WORK_S) fail("too close to the deadline to start");
        w.locked += b.face; w.unearned += b.premium;
        const r = w.rec(b.agent); r.bound++; r.faceBonded += b.face; r.live += b.face; r.principals.add(b.principal.toLowerCase());
        b.state = 2; return null;
      }
      case "submit_evidence": {
        const b = this.#bond(a[0]);
        if (b.state !== 2) fail("bond is not active");
        if (!same(sender, b.agent)) fail("only the agent can submit evidence");
        if (b.url !== "") fail("evidence is already committed");
        if (!originAdmits(w.host, String(a[1]))) fail("evidence must be served from the trusted origin");
        if (!/^[0-9a-f]{64}$/.test(String(a[2]))) fail("content_sha256 must be 64 lowercase hex characters");
        b.url = String(a[1]); b.hash = String(a[2]); b.submittedAt = w.now; return null;
      }
      case "request_verdict": {
        running(); const b = this.#bond(a[0]);
        if (b.state !== 2 && b.state !== 4) fail("bond is not awaiting a verdict");
        if (b.url === "") {
          if (w.now <= b.deadline) fail("deadline has not passed and nothing was delivered");
          return this.#record(b, 2, "no_delivery", "no delivery before deadline");
        }
        if (b.submittedAt > b.deadline + 600) return this.#record(b, 2, "late_delivery", "evidence committed after the deadline");
        const s = w.script;
        if (s.verdict === "honored") return this.#record(b, 1, "none", "fixture validators: criteria satisfied");
        if (s.verdict === "breached") return this.#record(b, 2, s.cause === "evidence_integrity" ? s.cause : "none", "fixture validators: criterion unmet");
        b.attempts++; b.cause = s.cause;
        if (b.attempts < MAX_ATTEMPTS && b.state === 2) return { bond: b.id, state: "retry", cause: s.cause, attempts: b.attempts };
        return this.#record(b, 3, s.cause, "fixture validators: could not decide");
      }
      case "appeal": {
        const b = this.#bond(a[0]);
        if (b.state !== 3) fail("no provisional verdict to appeal");
        if (!same(sender, b.principal) && !same(sender, b.agent)) fail("only a party can appeal");
        if (w.now > b.verdictAt + APPEAL_WINDOW_S) fail("appeal window has closed");
        b.state = 4; return null;
      }
      case "finalize": {
        running(); const b = this.#bond(a[0]);
        if (b.state !== 3) fail("bond has no provisional verdict");
        if (w.now <= b.verdictAt + APPEAL_WINDOW_S) fail("appeal window is still open");
        return this.#finalize(b);
      }
      case "withdraw": {
        const v = BigInt(String(a[0])); if (v <= 0n) fail("amount must be positive");
        const k = sender.toLowerCase(); const have = w.claimable.get(k) ?? 0n;
        if (v > have) fail("amount exceeds claimable balance");
        w.claimable.set(k, have - v); w.withdrawn += v; w.balance -= v;
        w.transfers.push({ to: sender, amount: v }); return w.transfers.length;
      }
      default: return fail(`fixture does not implement ${method}`);
    }
  }

  #record(b: FBond, verdict: number, cause: string, note: string): unknown {
    b.verdict = verdict; b.cause = cause; b.note = note; b.verdictAt = this.#w.now;
    if (b.state === 4) return this.#finalize(b);
    b.state = 3; return { bond: b.id, state: "provisional", verdict, cause };
  }
  #finalize(b: FBond): unknown {
    const w = this.#w; const outcome = b.verdict === 1 ? 5 : b.verdict === 2 ? 6 : 7;
    b.state = outcome; b.finalAt = w.now;
    const [p, ag, tr] = outcome === 5 ? [0n, b.face, b.premium] : outcome === 6 ? [b.face, 0n, b.premium] : [0n, b.face + b.premium, 0n];
    w.locked -= b.face; w.unearned -= b.premium;
    w.credit(b.principal, p); w.credit(b.agent, ag); w.credit(w.treasury, tr); w.earned += tr;
    const r = w.rec(b.agent); r.live = r.live > b.face ? r.live - b.face : 0n;
    if (outcome !== 7) {
      r.wf = Math.floor((r.wf * DECAY_NUM) / DECAY_DEN); r.wh = Math.floor((r.wh * DECAY_NUM) / DECAY_DEN);
      if (outcome === 6) { r.wf += SCALE; r.lost += b.face; } else r.wh += SCALE;
    }
    return { bond: b.id, state: ["honored", "breached", "void"][outcome - 5] };
  }
}

type Snap = string;
function structuredCloneWorld(w: FixtureWorld): Snap {
  return JSON.stringify({
    bonds: [...w.bonds.entries()].map(([k, v]) => [k, v]),
    records: [...w.records.entries()].map(([k, v]) => [k, { ...v, principals: [...v.principals] }]),
    claimable: [...w.claimable.entries()], locked: w.locked, unearned: w.unearned, earned: w.earned,
    withdrawn: w.withdrawn, balance: w.balance, nextId: w.nextId, transfers: w.transfers,
  }, (_k, v) => (typeof v === "bigint" ? { $big: v.toString() } : v));
}
function restoreWorld(w: FixtureWorld, s: Snap): void {
  const d = JSON.parse(s, (_k, v) => (v && typeof v === "object" && "$big" in v ? BigInt(v.$big) : v));
  w.bonds = new Map(d.bonds); w.claimable = new Map(d.claimable);
  w.records = new Map(d.records.map(([k, v]: [string, any]) => [k, { ...v, principals: new Set(v.principals) }]));
  w.locked = d.locked; w.unearned = d.unearned; w.earned = d.earned; w.withdrawn = d.withdrawn;
  w.balance = d.balance; w.nextId = d.nextId; w.transfers = d.transfers;
}
