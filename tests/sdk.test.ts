/**
 * SDK <-> contract integration. Drives the REAL contracts/GenBondsV4.py through
 * tests/sdk_bridge.py (stub runtime). Proves the SDK's call shapes, safety
 * checks and error mapping; does not prove anything about a live chain.
 */
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import {
  BondStates, GenBondsClient, GenBondsError, TransportError, commitEvidence, localQuote,
  originAdmits, sha256Hex, SUPPORTED_CONTRACT_VERSION,
} from "../src/sdk/index.ts";
import type { Transport, TxResult, WriteOptions } from "../src/sdk/index.ts";

const E = 10n ** 18n;
const addr = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const [OWNER, GUARD, PRIN, AGENT, STRANGER] = [1, 2, 3, 4, 5].map(addr);
const HOST = "https://artifacts.example";
const CRIT = "Return structured JSON for all 50 URLs. Every row must carry price and availability.";

const py = spawn("python3", ["tests/sdk_bridge.py"], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: py.stdout! })[Symbol.asyncIterator]();
async function rpc(req: Record<string, unknown>): Promise<any> {
  py.stdin!.write(JSON.stringify(req) + "\n");
  const { value } = await lines.next();
  const res = JSON.parse(value as string);
  if (!res.ok) throw new TransportError(res.error);
  return res.result;
}

class Bridge implements Transport {
  account: string | null;
  constructor(account: string | null) { this.account = account; }
  async read(method: string, args: unknown[]) {
    return String(await rpc({ op: "call", method, args, sender: this.account ?? STRANGER }));
  }
  async write(method: string, args: unknown[], opts: WriteOptions = {}): Promise<TxResult<unknown>> {
    const value = await rpc({ op: "call", method, args, sender: this.account, value: (opts.value ?? 0n).toString() });
    return { value };
  }
}

const principal = new GenBondsClient(new Bridge(PRIN));
const agent = new GenBondsClient(new Bridge(AGENT));
const stranger = new GenBondsClient(new Bridge(STRANGER));
const reader = new GenBondsClient(new Bridge(null));

async function expectCode(code: string, p: Promise<unknown>) {
  try { await p; } catch (e) {
    assert.ok(e instanceof GenBondsError, `not a GenBondsError: ${e}`);
    assert.equal((e as GenBondsError).code, code, (e as Error).message);
    return;
  }
  assert.fail(`expected ${code}`);
}

let ok = 0;
const pass = (m: string) => { ok++; console.log("  ok   ", m); };

await rpc({ op: "setup", owner: OWNER, guardian: GUARD });
const now: number = await rpc({ op: "now" });

const st = await reader.status();
assert.equal(st.version, SUPPORTED_CONTRACT_VERSION);
assert.equal(st.poolBackedEnabled, false);
pass("status reads and checks the contract version; pool-backed issuance reports disabled");

// quote: contract and local mirror agree for the same loss rate
const qin = { agent: AGENT, faceValue: 10n * E, durationHours: 24, riskMult: 150 };
const cq = await reader.getQuote(qin);
const lq = localQuote(qin, cq.lossRateBps);
assert.equal(cq.premium, lq.premium);
assert.equal(cq.premiumBps, lq.premiumBps);
assert.equal(cq.collateral, qin.faceValue);
assert.equal(cq.source, "contract");
pass("contract quote == local mirror quote (collateral-only)");

// full honoured lifecycle through the SDK
const task = { taskRef: "sdk-1", criteria: CRIT, faceValue: 10n * E, deadline: now + 24 * 3600 };
const { id, terms } = await principal.proposeBond({ task, agent: AGENT });
assert.ok(id >= 1 && JSON.parse(terms).collateral === JSON.parse(terms).face_value);
pass("proposeBond returns id and canonical terms");

const expectation = { principal: PRIN, taskRef: "sdk-1", criteria: CRIT, faceValue: 10n * E, deadline: task.deadline, maxPremium: 2n * E };
await expectCode("TERMS_MISMATCH", agent.acceptBond(id, { ...expectation, faceValue: 9n * E }));
await expectCode("TERMS_MISMATCH", agent.acceptBond(id, { ...expectation, criteria: CRIT + " (edited)" }));
await expectCode("TERMS_MISMATCH", agent.acceptBond(id, { ...expectation, maxPremium: 1n }));
await expectCode("TERMS_MISMATCH", agent.acceptBond(id, { ...expectation, principal: STRANGER }));
pass("acceptBond refuses terms that differ from the agent's expectation BEFORE signing");

assert.equal((await agent.acceptBond(id, expectation)).state, "ACCEPTED");
assert.equal((await agent.acceptBond(id, expectation)).state, "ACCEPTED"); // idempotent
await expectCode("NOT_PARTY", stranger.fundBond(id).catch((e) => { throw e; }));
pass("acceptBond is idempotent; strangers cannot fund");

const funded = await agent.fundBond(id);
assert.equal(funded.state, "ACTIVE");
assert.equal((await agent.fundBond(id)).state, "ACTIVE"); // idempotent
const acc1 = await reader.accounting();
assert.equal(acc1.lockedCollateral, 10n * E);
assert.equal(acc1.residue, 0n);
assert.equal(acc1.unearnedPremium, funded.premium);
pass("fundBond sends face+premium exactly; accounting shows locked collateral and unearned premium");

await expectCode("EVIDENCE_REJECTED", agent.submitEvidence({ bondId: id, url: "https://artifacts.example.evil.test/x", text: "t" }));
await expectCode("EVIDENCE_REJECTED", agent.submitEvidence({ bondId: id, url: HOST + "/../x", text: "t" }));
const body = JSON.stringify({ rows: 50 });
const url = HOST + "/sdk-1.json";
const withEvidence = await agent.submitEvidence({ bondId: id, url, text: body });
assert.equal(withEvidence.evidenceHash, await sha256Hex(body));
assert.deepEqual(await commitEvidence(url, body), { url, sha256: await sha256Hex(body) });
assert.equal((await agent.submitEvidence({ bondId: id, url, text: body })).evidenceHash, withEvidence.evidenceHash); // replay-safe
await expectCode("EVIDENCE_REJECTED", agent.submitEvidence({ bondId: id, url, text: "different" }));
assert.ok(originAdmits(HOST, url) && !originAdmits(HOST, HOST + "@evil/x"));
pass("evidence: origin checked client-side, hash committed, replay idempotent, substitution refused");

const prov = await stranger.requestVerdict(id);
assert.equal(prov.state, "PROVISIONAL");
let s = await stranger.settlement(id);
assert.equal(s.credited, null);
await expectCode("WINDOW", stranger.finalize(id));
pass("verdict is provisional; nothing is credited; early finalize maps to WINDOW");

await rpc({ op: "time", advance: 24 * 3600 + 1 });
s = await stranger.finalize(id);
assert.equal(s.outcome, "HONORED");
assert.equal(s.credited!.agent, 10n * E);
assert.match(s.note, /not .*received|credited to claimable/);
assert.equal(await reader.claimable(AGENT), 10n * E);
const w = await agent.withdraw(10n * E);
assert.equal(w.value, 1);
const transfers: Array<[string, number]> = await rpc({ op: "transfers" });
assert.equal(transfers.length, 1);
await expectCode("INSUFFICIENT_CLAIMABLE", agent.withdraw(1n));
const acc2 = await reader.accounting();
assert.equal(acc2.residue, 0n);
pass("finalize credits claimable; withdraw debits then transfers; overdraw maps to INSUFFICIENT_CLAIMABLE");

// breach path + appeal
await rpc({ op: "env", env: { verdict: ["breached", "none"] } });
const t2 = { ...task, taskRef: "sdk-2", deadline: (await rpc({ op: "now" })) + 24 * 3600 };
const p2 = await principal.proposeBond({ task: t2, agent: AGENT });
await agent.acceptBond(p2.id, { ...expectation, taskRef: "sdk-2", deadline: t2.deadline });
await agent.fundBond(p2.id);
await agent.submitEvidence({ bondId: p2.id, url: HOST + "/sdk-2.json", text: "x" });
await stranger.requestVerdict(p2.id);
const appealed = await agent.appeal(p2.id);
assert.equal(appealed.state, "APPEALED");
await rpc({ op: "env", env: { verdict: ["honored", "none"] } });
const finalised = await stranger.requestVerdict(p2.id);
assert.equal(finalised.state, "HONORED");
pass("appeal re-runs adjudication and its verdict is final");

// breach credited to principal
await rpc({ op: "env", env: { verdict: ["breached", "none"] } });
const t3 = { ...task, taskRef: "sdk-3", deadline: (await rpc({ op: "now" })) + 24 * 3600 };
const p3 = await principal.proposeBond({ task: t3, agent: AGENT });
await agent.acceptBond(p3.id, { ...expectation, taskRef: "sdk-3", deadline: t3.deadline });
await agent.fundBond(p3.id);
await rpc({ op: "time", advance: 25 * 3600 });
await stranger.requestVerdict(p3.id); // nothing delivered -> deterministic breach
await rpc({ op: "time", advance: 25 * 3600 });
const s3 = await stranger.finalize(p3.id);
assert.equal(s3.outcome, "BREACHED");
assert.equal(s3.credited!.principal, 10n * E);
assert.equal(await reader.claimable(PRIN), 10n * E);
pass("no delivery: deterministic breach, principal credited from agent collateral");

// pause maps to PAUSED
const owner = new GenBondsClient(new Bridge(OWNER));
await owner.status();
await rpc({ op: "call", method: "pause", args: ["drill"], sender: GUARD });
assert.equal((await reader.status()).paused, true);
await expectCode("PAUSED", principal.proposeBond({ task: { ...task, taskRef: "p" , deadline: (await rpc({ op: "now" })) + 24 * 3600 }, agent: AGENT }));
pass("pause surfaces as PAUSED");

// read-only client cannot sign
await expectCode("NO_SIGNER", reader.proposeBond({ task, agent: AGENT }));
const book = await reader.book(0, 50);
assert.ok(book.bonds.length >= 3 && book.bonds[0]!.id > book.bonds[1]!.id);
assert.equal(BondStates.HONORED, 5);
pass("read-only clients cannot sign; book is newest-first");

py.stdin!.end();
console.log(`${ok} sdk checks passed`);
