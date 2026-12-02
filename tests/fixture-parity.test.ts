/**
 * Pins the in-browser FIXTURE to the real contract source: one scripted
 * multi-bond scenario runs through the SDK against both, and bonds, accounting,
 * claimables and agent records must be identical at every checkpoint.
 * (Contract side = Python source on the stub runtime via tests/sdk_bridge.py.)
 */
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { FixtureWorld, GenBondsClient, TransportError } from "../src/sdk/index.ts";
import type { Transport, TxResult, WriteOptions } from "../src/sdk/index.ts";

const E = 10n ** 18n;
const addr = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const [OWNER, GUARD, PRIN, AGENT, STR] = [1, 2, 3, 4, 5].map(addr);
const CRIT = "Return structured JSON for all 50 URLs. Every row must carry price and availability.";

const py = spawn("python3", ["tests/sdk_bridge.py"], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: py.stdout! })[Symbol.asyncIterator]();
async function rpc(req: Record<string, unknown>): Promise<any> {
  py.stdin!.write(JSON.stringify(req) + "\n");
  const { value } = await lines.next();
  const r = JSON.parse(value as string);
  if (!r.ok) throw new TransportError(r.error);
  return r.result;
}
class Bridge implements Transport {
  account: string | null; constructor(a: string | null) { this.account = a; }
  async read(method: string, args: unknown[]) { return String(await rpc({ op: "call", method, args, sender: this.account ?? STR })); }
  async write(method: string, args: unknown[], o: WriteOptions = {}): Promise<TxResult<unknown>> {
    return { value: await rpc({ op: "call", method, args, sender: this.account, value: (o.value ?? 0n).toString() }) };
  }
}

await rpc({ op: "setup", owner: OWNER, guardian: GUARD });
await rpc({ op: "env", env: { risk: 150, verdict: ["honored", "none"] } });
const world = new FixtureWorld();
world.now = await rpc({ op: "now" });
world.riskMult = 150;
const treasury = OWNER; // contract treasury = deployer
world.treasury; // (fixture treasury address differs; compared by amount below)

const C = {
  real: { p: new GenBondsClient(new Bridge(PRIN)), a: new GenBondsClient(new Bridge(AGENT)), s: new GenBondsClient(new Bridge(STR)) },
  fix: { p: new GenBondsClient(world.transport(PRIN)), a: new GenBondsClient(world.transport(AGENT)), s: new GenBondsClient(world.transport(STR)) },
};
const both = async (fn: (c: typeof C.real) => Promise<unknown>) => { const r = await fn(C.real); const f = await fn(C.fix); return [r, f]; };
const adv = async (s: number) => { await rpc({ op: "time", advance: s }); world.advance(s); };
const script = async (v: [string, string]) => { await rpc({ op: "env", env: { verdict: v } }); world.script = { verdict: v[0] as any, cause: v[1] };};

async function sameBond(id: number, label: string) {
  const [r, f] = (await both((c) => c.s.getBond(id))) as any[];
  for (const k of ["state", "faceValue", "premium", "premiumBps", "lossRateBps", "riskMult", "verdict", "cause", "attempts", "artifactUrl", "evidenceHash", "accepted"]) {
    assert.deepEqual(f[k], r[k], `${label}: bond.${k}`);
  }
}
async function sameBooks(label: string) {
  const [r, f] = (await both((c) => c.s.accounting())) as any[];
  for (const k of ["lockedCollateral", "unearnedPremium", "claimableTotal", "premiumsEarned", "withdrawnTotal", "liabilities", "balance", "residue"]) {
    assert.deepEqual(f[k], r[k], `${label}: accounting.${k}`);
  }
  for (const who of [PRIN, AGENT]) {
    const [cr, cf] = await both((c) => c.s.claimable(who));
    assert.equal(cf, cr, `${label}: claimable(${who})`);
  }
  const [pr, pf] = (await both((c) => c.s.priceOfTrust(AGENT))) as any[];
  assert.deepEqual(pf, pr, `${label}: price_of_trust`);
}
void treasury;

async function open(ref: string, hours = 24) {
  const now: number = await rpc({ op: "now" });
  const task = { taskRef: ref, criteria: CRIT, faceValue: 10n * E, deadline: now + hours * 3600 };
  const [r, f] = (await both((c) => c.p.proposeBond({ task, agent: AGENT }))) as any[];
  assert.equal(f.id, r.id);
  const exp = { principal: PRIN, taskRef: ref, criteria: CRIT, faceValue: 10n * E, deadline: task.deadline, maxPremium: 5n * E };
  await both((c) => c.a.acceptBond(r.id, exp));
  await both((c) => c.a.fundBond(r.id));
  await sameBond(r.id, `${ref} funded`); await sameBooks(`${ref} funded`);
  return r.id as number;
}
const ev = (ref: string) => ({ url: `https://artifacts.example/${ref}.json`, text: `{"ref":"${ref}"}` });

// 1 honoured
let id = await open("a");
await both((c) => c.a.submitEvidence({ bondId: id, ...ev("a") }));
await both((c) => c.s.requestVerdict(id)); await sameBond(id, "a prov");
await adv(24 * 3600 + 1);
await both((c) => c.s.finalize(id)); await sameBond(id, "a final"); await sameBooks("a final");

// 2 breach, appeal flips it
await script(["breached", "none"]);
id = await open("b");
await both((c) => c.a.submitEvidence({ bondId: id, ...ev("b") }));
await both((c) => c.s.requestVerdict(id));
await both((c) => c.a.appeal(id)); await sameBond(id, "b appealed");
await script(["honored", "none"]);
await both((c) => c.s.requestVerdict(id)); await sameBond(id, "b final"); await sameBooks("b final");

// 3 no delivery
id = await open("c");
await adv(25 * 3600);
await both((c) => c.s.requestVerdict(id));
await adv(25 * 3600);
await both((c) => c.s.finalize(id)); await sameBond(id, "c final"); await sameBooks("c final");

// 4 indeterminate twice -> void, record untouched
await script(["indeterminate", "evidence_unavailable"]);
id = await open("d");
await both((c) => c.a.submitEvidence({ bondId: id, ...ev("d") }));
await both((c) => c.s.requestVerdict(id)); await sameBond(id, "d retry");
await both((c) => c.s.requestVerdict(id)); await sameBond(id, "d void prov");
await adv(25 * 3600);
await both((c) => c.s.finalize(id)); await sameBond(id, "d final"); await sameBooks("d final");

// 5 withdrawals and failure parity
await both((c) => c.a.withdraw(5n * E)); await sameBooks("withdraw");
for (const [name, fn] of [
  ["overdraw", (c: typeof C.real) => c.a.withdraw(10_000n * E)],
  ["stranger fund", (c: typeof C.real) => c.s.fundBond(id)],
  ["bad origin", (c: typeof C.real) => c.a.submitEvidence({ bondId: id, url: "https://artifacts.example.evil.test/x", text: "x" })],
] as const) {
  const codes = [] as string[];
  for (const c of [C.real, C.fix]) { try { await fn(c); codes.push("ok"); } catch (e: any) { codes.push(e.code); } }
  assert.equal(codes[0], codes[1], `${name}: ${codes.join(" vs ")}`);
  assert.notEqual(codes[0], "ok", name);
}
await sameBooks("after failures");

py.stdin!.end();
console.log("  ok    fixture and contract agree on bonds, accounting, claimables and agent record across 4 lifecycles + failure codes");
