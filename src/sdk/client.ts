/**
 * GenBondsClient — the integration surface for GenBonds v4.0 (collateral-only).
 *
 * One method ≈ one contract call. There is no server in the middle: the client
 * reads terms from the chain, checks them against what the caller expected, and
 * only then signs. Retry safety: reads are idempotent; writes first check the
 * on-chain state and return the existing result if the step already happened,
 * and after an ambiguous failure they re-read state before reporting an error.
 */
import {
  durationLoadBps,
  premiumBps,
  quantiseRisk,
  PREMIUM_CAP_BPS,
  BPS,
} from "../core/pricing.ts";
import { GenBondsError, mapRevert } from "./errors.ts";
import { originAdmits, sha256Hex } from "./evidence.ts";
import {
  FINAL_STATES,
  STATE_NAMES,
  VERDICTS,
  type Accounting,
  type Bond,
  type ContractStatus,
  type Quote,
  type QuoteInput,
  type TaskSpec,
  type Transport,
  type TxResult,
  type Wei,
} from "./types.ts";

/** Contract version this SDK was written against. Mismatch is an error, not a warning. */
export const SUPPORTED_CONTRACT_VERSION = "genbonds-v4.0.0-collateral-only";

const big = (v: unknown): bigint => BigInt(String(v));

function parseBond(raw: any): Bond {
  if (raw?.error) throw new GenBondsError("UNKNOWN_BOND", String(raw.error));
  return {
    id: raw.id,
    taskRef: raw.task_ref,
    principal: raw.principal,
    agent: raw.agent,
    faceValue: big(raw.face_value),
    collateral: big(raw.collateral),
    premium: big(raw.premium),
    premiumBps: raw.premium_bps,
    lossRateBps: raw.loss_rate_bps,
    riskMult: raw.risk_mult,
    deadline: raw.deadline,
    state: STATE_NAMES[raw.state] ?? "PROPOSED",
    accepted: raw.accepted === 1,
    criteria: raw.criteria,
    artifactUrl: raw.artifact_url,
    evidenceHash: raw.evidence_hash,
    submittedAt: raw.submitted_at,
    attempts: raw.attempts,
    verdict: VERDICTS[raw.verdict] ?? "none",
    cause: raw.cause,
    note: raw.note,
    verdictAt: raw.verdict_at,
    appealWindowEnds: raw.appeal_window_ends,
    finalAt: raw.final_at,
  };
}

export interface AcceptExpectation {
  principal: string;
  taskRef: string;
  criteria: string;
  faceValue: Wei;
  deadline: number;
  /** The most premium the agent is willing to pay. */
  maxPremium: Wei;
}

export interface Settlement {
  bondId: number;
  /** HONORED | BREACHED | VOID once final. */
  outcome: Bond["state"];
  /** Credited to claimable balances inside the contract. This is NOT receipt of funds. */
  credited: { principal: Wei; agent: Wei; treasury: Wei } | null;
  /** True only when a withdrawal transaction has been submitted; receipt on the host chain is verified separately. */
  note: string;
}

export class GenBondsClient {
  #t: Transport;
  #statusCache: ContractStatus | null = null;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  get account(): string {
    const a = this.#t.account;
    if (!a) throw new GenBondsError("NO_SIGNER", "this client has no signing account; reads only");
    return a;
  }

  // ------------------------------------------------------------------ reads

  async #json(method: string, args: unknown[] = []): Promise<any> {
    try {
      return JSON.parse(await this.#t.read(method, args));
    } catch (e) {
      throw mapRevert(e);
    }
  }

  /** Reads status AND checks the contract version this SDK understands. */
  async status(): Promise<ContractStatus> {
    const r = await this.#json("status");
    if (r.version !== SUPPORTED_CONTRACT_VERSION) {
      throw new GenBondsError(
        "CONTRACT_REVERT",
        `contract reports version "${r.version}", SDK supports "${SUPPORTED_CONTRACT_VERSION}". ` +
          "A version string is a label, not proof of bytecode: verify the source hash out of band.",
      );
    }
    this.#statusCache = {
      version: r.version,
      paused: r.paused === 1,
      resumeRequested: r.resume_requested === 1,
      resumeAfter: r.resume_after,
      poolBackedEnabled: r.pool_backed_enabled === true,
      trustedEvidenceHost: r.trusted_evidence_host,
      totalBonds: r.total_bonds,
    };
    return this.#statusCache;
  }

  async accounting(): Promise<Accounting> {
    const r = await this.#json("accounting");
    return {
      lockedCollateral: big(r.locked_collateral),
      unearnedPremium: big(r.unearned_premium),
      claimableTotal: big(r.claimable_total),
      premiumsEarned: big(r.premiums_earned),
      withdrawnTotal: big(r.withdrawn_total),
      liabilities: big(r.liabilities),
      balance: big(r.balance),
      residue: big(r.residue),
    };
  }

  async getBond(id: number): Promise<Bond> {
    return parseBond(await this.#json("get_bond", [id]));
  }

  async getTerms(id: number): Promise<string> {
    try {
      return await this.#t.read("get_terms", [id]);
    } catch (e) {
      throw mapRevert(e);
    }
  }

  async book(cursor = 0, limit = 50): Promise<{ bonds: Bond[]; nextCursor: number; exhausted: boolean }> {
    const r = await this.#json("book", [cursor, limit]);
    return { bonds: r.bonds.map(parseBond), nextCursor: r.next_cursor, exhausted: r.exhausted };
  }

  async claimable(account: string): Promise<Wei> {
    return big(await this.#t.read("claimable_of", [account]));
  }

  async priceOfTrust(agent: string): Promise<{
    lossRateBps: number; basePremiumBps: number; effectiveSettlements: number;
    bondsBound: number; liveExposure: Wei; distinctPrincipals: number; evidenced: boolean;
  }> {
    const r = await this.#json("price_of_trust", [agent]);
    return {
      lossRateBps: r.loss_rate_bps,
      basePremiumBps: r.base_premium_bps,
      effectiveSettlements: r.effective_settlements,
      bondsBound: r.bonds_bound,
      liveExposure: big(r.live_exposure),
      distinctPrincipals: r.distinct_principals,
      evidenced: r.evidenced,
    };
  }

  /** Quote from the contract (authoritative for the current record). */
  async getQuote(q: QuoteInput): Promise<Quote> {
    const r = await this.#json("quote", [q.agent, q.faceValue.toString(), q.durationHours, q.riskMult ?? 100]);
    return {
      lossRateBps: r.loss_rate_bps,
      durationLoadBps: r.duration_load_bps,
      riskMult: r.risk_mult,
      premiumBps: r.premium_bps,
      premium: big(r.premium),
      collateralBps: r.collateral_bps,
      collateral: big(r.collateral),
      declinable: r.declinable,
      bindable: r.bindable,
      poolBackedEnabled: r.pool_backed_enabled,
      source: "contract",
    };
  }

  // ----------------------------------------------------------------- writes

  async #write(method: string, args: unknown[], value?: Wei): Promise<TxResult<unknown>> {
    try {
      return await this.#t.write(method, args, value === undefined ? undefined : { value });
    } catch (e) {
      throw mapRevert(e);
    }
  }

  /** Principal proposes terms to a named agent. Premium is fixed by the contract's consensus scoring. */
  async proposeBond(args: { task: TaskSpec; agent: string }): Promise<{ id: number; terms: string }> {
    const { task, agent } = args;
    const sender = this.account;
    const res = await this.#write("propose", [
      agent, task.taskRef, task.criteria, task.faceValue.toString(), task.deadline,
    ]);
    let id = typeof res.value === "number" ? res.value : Number(res.value);
    if (!Number.isInteger(id) || id <= 0) {
      // Some transports cannot decode return values: find our proposal on the book.
      const page = await this.book(0, 50);
      const mine = page.bonds.find(
        (b) => b.principal.toLowerCase() === sender.toLowerCase() &&
          b.agent.toLowerCase() === agent.toLowerCase() && b.taskRef === task.taskRef && b.state === "PROPOSED",
      );
      if (!mine) throw new GenBondsError("CONTRACT_REVERT", "proposal submitted but not found on the book; do not resubmit blindly");
      id = mine.id;
    }
    return { id, terms: await this.getTerms(id) };
  }

  /**
   * Agent-side acceptance. The terms are read from the chain and checked
   * against what the agent expected BEFORE signing; a mismatch throws.
   * Idempotent: an already-accepted/active bond returns as-is.
   */
  async acceptBond(id: number, expect: AcceptExpectation): Promise<Bond> {
    const bond = await this.getBond(id);
    if (bond.state !== "PROPOSED") {
      if (["ACCEPTED", "ACTIVE"].includes(bond.state) && bond.agent.toLowerCase() === this.account.toLowerCase()) return bond;
      throw new GenBondsError("WRONG_STATE", `bond is ${bond.state}`);
    }
    const terms = await this.getTerms(id);
    const t = JSON.parse(terms);
    const problems: string[] = [];
    if (String(t.agent).toLowerCase() !== this.account.toLowerCase()) problems.push("agent is not this account");
    if (String(t.principal).toLowerCase() !== expect.principal.toLowerCase()) problems.push("principal differs");
    if (t.task_ref !== expect.taskRef) problems.push("task_ref differs");
    if (t.criteria !== expect.criteria) problems.push("criteria differ");
    if (t.face_value !== expect.faceValue.toString()) problems.push("face value differs");
    if (t.collateral !== t.face_value) problems.push("collateral is not 100% of face value");
    if (t.deadline !== expect.deadline) problems.push("deadline differs");
    if (big(t.premium) > expect.maxPremium) problems.push("premium exceeds the maximum you allowed");
    if (t.contract_version !== SUPPORTED_CONTRACT_VERSION) problems.push("unsupported contract version");
    if (problems.length) {
      throw new GenBondsError("TERMS_MISMATCH", `refusing to accept: ${problems.join("; ")}`);
    }
    await this.#write("accept", [id, terms]);
    return this.getBond(id);
  }

  /** Agent locks collateral + premium. Computes the exact value; idempotent. */
  async fundBond(id: number): Promise<Bond> {
    const bond = await this.getBond(id);
    if (bond.state === "ACTIVE") return bond;
    if (bond.state !== "ACCEPTED") throw new GenBondsError("WRONG_STATE", `bond is ${bond.state}, expected ACCEPTED`);
    try {
      await this.#write("fund", [id], bond.faceValue + bond.premium);
    } catch (e) {
      const after = await this.getBond(id).catch(() => null);
      if (after?.state === "ACTIVE") return after; // landed despite the error
      throw e;
    }
    return this.getBond(id);
  }

  /** Commit evidence: origin and hash are checked locally first. One submission per bond. */
  async submitEvidence(args: { bondId: number; url: string; text: string }): Promise<Bond> {
    const st = this.#statusCache ?? (await this.status());
    if (!originAdmits(st.trustedEvidenceHost, args.url)) {
      throw new GenBondsError("EVIDENCE_REJECTED", `url must be under ${st.trustedEvidenceHost}/`);
    }
    const bond = await this.getBond(args.bondId);
    const sha = await sha256Hex(args.text);
    if (bond.artifactUrl !== "") {
      if (bond.artifactUrl === args.url && bond.evidenceHash === sha) return bond; // idempotent replay
      throw new GenBondsError("EVIDENCE_REJECTED", "different evidence is already committed for this bond");
    }
    await this.#write("submit_evidence", [args.bondId, args.url, sha]);
    return this.getBond(args.bondId);
  }

  async requestVerdict(id: number): Promise<Bond> {
    await this.#write("request_verdict", [id]);
    return this.getBond(id);
  }

  async appeal(id: number): Promise<Bond> {
    await this.#write("appeal", [id]);
    return this.getBond(id);
  }

  async finalize(id: number): Promise<Settlement> {
    const before = await this.getBond(id);
    if (!FINAL_STATES.has(before.state)) await this.#write("finalize", [id]);
    return this.settlement(id);
  }

  /**
   * What happened to the money, stated precisely. `credited` means the
   * contract has recorded an obligation; it never means funds were received.
   */
  async settlement(id: number): Promise<Settlement> {
    const b = await this.getBond(id);
    if (!["HONORED", "BREACHED", "VOID"].includes(b.state)) {
      return { bondId: id, outcome: b.state, credited: null, note: "not final: nothing has been credited" };
    }
    const total = b.faceValue + b.premium;
    const credited =
      b.state === "HONORED" ? { principal: 0n, agent: b.faceValue, treasury: b.premium }
      : b.state === "BREACHED" ? { principal: b.faceValue, agent: 0n, treasury: b.premium }
      : { principal: 0n, agent: total, treasury: 0n };
    return {
      bondId: id,
      outcome: b.state,
      credited,
      note: "credited to claimable balances inside the contract; call withdraw() and verify receipt on the host chain",
    };
  }

  /** Debits claimable first, then the contract emits a transfer. Returns the withdrawal id if decodable. */
  async withdraw(amount: Wei): Promise<TxResult<unknown>> {
    return this.#write("withdraw", [amount.toString()]);
  }

  async recreditBounced(withdrawalId: number): Promise<void> {
    await this.#write("recredit_bounced", [withdrawalId]);
  }

  /** Poll until a predicate holds. The sleeper is injected so tests do not wait. */
  async waitFor(
    id: number,
    done: (b: Bond) => boolean,
    opts: { intervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ): Promise<Bond> {
    const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    const interval = opts.intervalMs ?? 2_000;
    const limit = opts.timeoutMs ?? 120_000;
    let waited = 0;
    for (;;) {
      const b = await this.getBond(id);
      if (done(b)) return b;
      if (waited >= limit) throw new GenBondsError("WINDOW", `timed out waiting on bond ${id} (state ${b.state})`);
      await sleep(interval);
      waited += interval;
    }
  }
}

/** Pure local quote from a known loss rate: for sliders and previews. Matches the contract's collateral-only quote. */
export function localQuote(input: QuoteInput, lossRateBps: number): Quote {
  const mult = quantiseRisk(input.riskMult ?? 100);
  const dur = durationLoadBps(input.durationHours);
  const prem = premiumBps(lossRateBps, dur, 0, mult);
  return {
    lossRateBps,
    durationLoadBps: dur,
    riskMult: mult,
    premiumBps: prem,
    premium: (input.faceValue * BigInt(prem)) / BigInt(BPS),
    collateralBps: BPS,
    collateral: input.faceValue,
    declinable: prem >= PREMIUM_CAP_BPS,
    bindable: prem < PREMIUM_CAP_BPS,
    poolBackedEnabled: false,
    source: "local-mirror",
  };
}
