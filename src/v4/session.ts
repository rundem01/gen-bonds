/**
 * Workspace session: a FixtureWorld, three clients' worth of personas, and a
 * seeded history that exists only to give the UI something real-shaped to
 * render. Seeds go through the same SDK calls a user would make. Nothing here
 * is a deployment, a network or money.
 */
import { FixtureWorld, GenBondsClient } from "../sdk/index.ts";

export interface Persona { key: string; label: string; role: "principal" | "agent" | "keeper"; address: string }

const A = (n: number) => "0x" + n.toString(16).padStart(40, "0");
export const PERSONAS: Persona[] = [
  { key: "meridian", label: "Meridian Ops", role: "principal", address: A(0xa1) },
  { key: "ledger", label: "ledger-recon-01", role: "agent", address: A(0xb1) },
  { key: "scrape", label: "scrape-fleet-alpha", role: "agent", address: A(0xb2) },
  { key: "sqlw", label: "sql-writer-prime", role: "agent", address: A(0xb3) },
  { key: "keeper", label: "Any caller", role: "keeper", address: A(0xc1) },
];

const E = 10n ** 18n;
const HOUR = 3600;
const CRIT = {
  recon: "Reconcile the March ledger export against the bank feed. Every unmatched line must be listed with its amount, and the total variance must be stated to the cent.",
  scrape: "Return structured JSON for all 4,000 product URLs in the input list. Every row must carry price, currency and availability. Missing rows are a breach.",
  sql: "Write and run a query returning weekly active accounts by plan tier for the last 12 weeks. Provide the SQL, the row count and the result as a CSV.",
  invoice: "Extract line items, tax and totals from 1,200 scanned invoices. Totals must agree with each invoice's stated total within one cent.",
};

export interface Session {
  world: FixtureWorld;
  persona: Persona;
  labels: Map<string, string>;
  client(p?: Persona): GenBondsClient;
  setPersona(key: string): void;
  now(): number;
}

let singleton: Promise<Session> | null = null;
export function session(): Promise<Session> { return (singleton ??= build()); }

async function build(): Promise<Session> {
  const world = new FixtureWorld();
  const realNow = world.now;
  world.now = realNow - 12 * 24 * HOUR;
  const labels = new Map(PERSONAS.map((p) => [p.address.toLowerCase(), p.label]));
  labels.set(world.treasury.toLowerCase(), "treasury");
  const by = (k: string) => PERSONAS.find((p) => p.key === k)!;
  const cl = (p: Persona) => new GenBondsClient(world.transport(p.address));
  const P = by("meridian"), K = by("keeper");

  async function life(agent: Persona, ref: string, crit: string, face: bigint, hours: number, outcome: "honored" | "breached" | "nodelivery" | "void" | "stop-provisional" | "stop-active" | "stop-accepted" | "stop-proposed") {
    world.riskMult = 150;
    const deadline = world.now + hours * HOUR;
    const { id } = await cl(P).proposeBond({ task: { taskRef: ref, criteria: crit, faceValue: face, deadline }, agent: agent.address });
    if (outcome === "stop-proposed") return id;
    await cl(agent).acceptBond(id, { principal: P.address, taskRef: ref, criteria: crit, faceValue: face, deadline, maxPremium: face });
    if (outcome === "stop-accepted") return id;
    await cl(agent).fundBond(id);
    if (outcome === "stop-active") return id;
    if (outcome === "nodelivery") {
      world.advance(hours * HOUR + 60);
      await cl(K).requestVerdict(id);
    } else {
      world.script = outcome === "void" ? { verdict: "indeterminate", cause: "evidence_unavailable" }
        : { verdict: outcome === "honored" || outcome === "stop-provisional" ? "honored" : "breached", cause: "none" };
      await cl(agent).submitEvidence({ bondId: id, url: `${world.host}/${ref}.json`, text: JSON.stringify({ ref, rows: 1 }) });
      await cl(K).requestVerdict(id);
      if (outcome === "void") await cl(K).requestVerdict(id);
    }
    if (outcome === "stop-provisional") return id;
    world.advance(25 * HOUR);
    await cl(K).finalize(id);
    return id;
  }

  const L = by("ledger"), S = by("scrape"), Q = by("sqlw");
  for (let i = 0; i < 4; i++) { await life(L, `recon-mar-${i + 1}`, CRIT.recon, BigInt(8 + i * 3) * E, 24, "honored"); world.advance(2 * HOUR); }
  await life(S, "catalogue-q1", CRIT.scrape, 20n * E, 24, "honored"); world.advance(HOUR);
  await life(S, "catalogue-q2", CRIT.scrape, 24n * E, 24, "breached"); world.advance(HOUR);
  await life(S, "catalogue-q3", CRIT.scrape, 12n * E, 12, "nodelivery"); world.advance(HOUR);
  await life(Q, "wau-by-tier", CRIT.sql, 6n * E, 24, "void");
  world.now = Math.max(world.now, realNow);
  world.script = { verdict: "honored", cause: "none" };
  await life(L, "recon-apr-1", CRIT.recon, 14n * E, 48, "stop-provisional");
  await life(S, "catalogue-q4", CRIT.scrape, 18n * E, 36, "stop-active");
  await life(Q, "invoice-batch-7", CRIT.invoice, 9n * E, 72, "stop-accepted");
  await life(L, "recon-apr-2", CRIT.recon, 11n * E, 24, "stop-proposed");

  const s: Session = {
    world, persona: by("meridian"), labels,
    client: (p) => cl(p ?? s.persona),
    setPersona(key) { s.persona = by(key); },
    now: () => world.now,
  };
  return s;
}
