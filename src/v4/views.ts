/**
 * v4 workspace views. Every number comes from the SDK; every write goes
 * through it. Screens say what they know: "credited" is a contract ledger
 * entry, never "received".
 */
import { toWei } from "../core/format.ts";
import { localQuote, GenBondsError, type Bond } from "../sdk/index.ts";
import { PERSONAS, type Persona, type Session } from "./session.ts";
import { bps, esc, money, moneyBare, sortBonds, stateChip, STATE_LABEL, when, who } from "./ui.ts";

export interface Ctx {
  s: Session;
  host: HTMLElement;
  go(hash: string): void;
  rerender(): void;
  say(message: string, tone?: "ok" | "error"): void;
}

const MIN_CRIT = 40;

// ------------------------------------------------------------------ explorer

export async function explorer(c: Ctx, params: URLSearchParams): Promise<void> {
  const cl = c.s.client();
  const all = sortBonds((await cl.book(0, 50)).bonds);
  const q = (params.get("q") ?? "").toLowerCase();
  const st = params.get("state") ?? "";
  const rows = all.filter((b) =>
    (!st || b.state === st) &&
    (!q || `${b.taskRef} ${b.id} ${b.criteria} ${c.s.labels.get(b.agent.toLowerCase()) ?? ""} ${b.agent}`.toLowerCase().includes(q)));
  const states = [...new Set(all.map((b) => b.state))];
  const now = c.s.now();
  c.host.innerHTML = `
  <header class="page4__head">
    <h1 class="page4__title">Bonds</h1>
    <p class="page4__lede">Every bond is a two-party agreement with the agent's collateral locked behind it. Status is read from the contract state machine, not inferred.</p>
  </header>
  <form class="filters" role="search" data-filters>
    <label class="field4"><span>Search</span><input type="search" name="q" value="${esc(params.get("q") ?? "")}" placeholder="task, agent or criteria…" autocomplete="off" spellcheck="false"></label>
    <label class="field4"><span>Status</span>
      <select name="state"><option value="">all (${all.length})</option>
      ${states.map((x) => `<option value="${x}" ${x === st ? "selected" : ""}>${STATE_LABEL[x]} (${all.filter((b) => b.state === x).length})</option>`).join("")}</select></label>
    <button class="button4" type="submit">Apply</button>
    ${q || st ? `<a class="link4" href="#/bonds">Clear</a>` : ""}
  </form>
  <p class="count4" role="status">${rows.length} of ${all.length} bonds</p>
  ${rows.length === 0 ? `<p class="empty4">No bond matches. ${all.length ? "Clear the filter to see all " + all.length + "." : "Propose one from New bond."}</p>` : `
  <table class="ledger4">
    <caption class="sr">Bond ledger, newest first</caption>
    <thead><tr><th scope="col">Bond</th><th scope="col">Agent</th><th scope="col" class="num">Face, test-ETH</th><th scope="col" class="num">Premium</th><th scope="col">Status</th><th scope="col">Deadline</th></tr></thead>
    <tbody>${rows.map((b) => `
      <tr>
        <th scope="row" class="ledger4__id"><a href="#/bonds/${b.id}"><span class="id4">${String(b.id).padStart(4, "0")}</span> ${esc(b.taskRef)}</a></th>
        <td data-label="Agent">${who(c.s.labels, b.agent)}</td>
        <td data-label="Face" class="num">${moneyBare(b.faceValue)}</td>
        <td data-label="Premium" class="num">${moneyBare(b.premium)} <small>${bps(b.premiumBps)}</small></td>
        <td data-label="Status">${stateChip(b.state)}</td>
        <td data-label="Deadline">${when(b.deadline, now)}</td>
      </tr>`).join("")}</tbody>
  </table>`}`;
  c.host.querySelector<HTMLFormElement>("[data-filters]")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const p = new URLSearchParams();
    for (const k of ["q", "state"]) { const v = String(f.get(k) ?? "").trim(); if (v) p.set(k, v); }
    c.go("#/bonds" + (p.size ? "?" + p : ""));
  });
}

// -------------------------------------------------------------------- detail

type StepState = "done" | "current" | "pending" | "skipped";
interface Step { name: string; state: StepState; detail: string }

function railProgress(list: Step[]): number {
  let last = 0;
  list.forEach((s, i) => { if (s.state === "done") last = i; });
  return list.length > 1 ? Number((last / (list.length - 1)).toFixed(3)) : 0;
}

function steps(b: Bond, now: number): Step[] {
  const funded = ["ACTIVE", "PROVISIONAL", "APPEALED", "HONORED", "BREACHED", "VOID"].includes(b.state);
  const final = ["HONORED", "BREACHED", "VOID"].includes(b.state);
  const cancelled = b.state === "CANCELLED";
  const skip = (cond: boolean): StepState => (cancelled ? "skipped" : cond ? "done" : "pending");
  const windowOpen = b.state === "PROVISIONAL" && now <= b.appealWindowEnds;
  const list: Step[] = [
    { name: "Proposed", state: "done", detail: "Principal fixed the terms and the premium." },
    { name: "Accepted", state: skip(b.accepted), detail: b.accepted ? "Agent reproduced the terms exactly." : "Waiting for the named agent." },
    { name: "Funded", state: skip(funded), detail: funded ? `${money(b.faceValue + b.premium)} locked: collateral plus premium.` : "Agent sends face value plus premium." },
    { name: "Evidence", state: skip(b.artifactUrl !== ""), detail: b.artifactUrl ? "Committed with a SHA-256 hash." : funded ? "No evidence committed yet." : "After funding." },
    { name: "Verdict", state: skip(b.verdictAt > 0), detail: b.verdictAt ? `${b.verdict}${b.cause !== "none" ? " · " + b.cause.replace(/_/g, " ") : ""}${b.state === "PROVISIONAL" ? " (provisional)" : ""}` : "Not adjudicated." },
    { name: "Appeal window", state: cancelled ? "skipped" : b.state === "APPEALED" ? "done" : windowOpen ? "current" : b.verdictAt && b.state !== "PROVISIONAL" ? "done" : b.verdictAt ? "done" : "pending",
      detail: b.state === "APPEALED" ? "Appealed. The re-run verdict is final." : windowOpen ? "Open. Either party may appeal once." : b.verdictAt ? "Closed." : "Opens with the verdict." },
    { name: "Final", state: cancelled ? "skipped" : final ? "done" : "pending", detail: final ? `${STATE_LABEL[b.state]}.` : "Not final." },
    { name: "Settlement", state: cancelled ? "skipped" : final ? "done" : "pending", detail: final ? "Credited to claimable balances. Not yet withdrawn." : "Nothing credited." },
  ];
  const cur = list.findIndex((s) => s.state === "pending");
  if (cur >= 0 && !cancelled && list[cur]!.state === "pending") list[cur]!.state = "current";
  return list;
}

export async function detail(c: Ctx, id: number): Promise<void> {
  const cl = c.s.client();
  let b: Bond;
  try { b = await cl.getBond(id); } catch {
    c.host.innerHTML = `<p class="empty4">No bond ${id}. <a href="#/bonds">Back to the ledger</a>.</p>`; return;
  }
  const terms = await cl.getTerms(id);
  const now = c.s.now();
  const settlement = await cl.settlement(id);
  const p = c.s.persona;
  const isAgent = p.address.toLowerCase() === b.agent.toLowerCase();
  const isPrincipal = p.address.toLowerCase() === b.principal.toLowerCase();
  const sf = steps(b, now);

  c.host.innerHTML = `
  <p class="crumb"><a href="#/bonds">Bonds</a></p>
  <header class="page4__head page4__head--bond">
    <h1 class="page4__title"><span class="id4">${String(b.id).padStart(4, "0")}</span> ${esc(b.taskRef)}</h1>
    ${stateChip(b.state)}
  </header>
  <dl class="money4">
    <div><dt>Face value, test-ETH</dt><dd>${moneyBare(b.faceValue)}</dd></div>
    <div><dt>Collateral locked by agent, test-ETH</dt><dd>${moneyBare(b.collateral)} <small>100% of face</small></dd></div>
    <div><dt>Premium, test-ETH</dt><dd>${moneyBare(b.premium)} <small>${bps(b.premiumBps)}</small></dd></div>
    <div><dt>Deadline</dt><dd class="dd-time">${when(b.deadline, now)}</dd></div>
  </dl>
  <p class="parties">Principal ${who(c.s.labels, b.principal)} <span aria-hidden="true">→</span> agent ${who(c.s.labels, b.agent)}. A breach pays the principal from the agent's collateral. No pool capital is at risk in v4.0.</p>

  <div class="detail4">
    <section aria-labelledby="h-life">
      <h2 id="h-life" class="h4">Lifecycle</h2>
      <ol class="rail" data-rail style="--p:${railProgress(sf)}">
        ${sf.map((s) => `<li class="rail__step" data-step="${s.state}"><span class="rail__mark" aria-hidden="true"></span><div><b>${s.name}</b><span class="sr"> — ${s.state}</span><p>${esc(s.detail)}</p></div></li>`).join("")}
      </ol>
    </section>

    <div class="detail4__main">
      <section aria-labelledby="h-act">
        <h2 id="h-act" class="h4">Next step</h2>
        <div data-actions>${actions(b, p, isAgent, isPrincipal, now)}</div>
      </section>

      <section aria-labelledby="h-ev">
        <h2 id="h-ev" class="h4">Evidence and adjudication</h2>
        <dl class="facts">
          <dt>Artifact</dt><dd>${b.artifactUrl ? `<code>${esc(b.artifactUrl)}</code>` : "none committed"}</dd>
          <dt>SHA-256 commitment</dt><dd>${b.evidenceHash ? `<code class="hash">${b.evidenceHash}</code>` : "—"}</dd>
          <dt>Committed at</dt><dd>${b.submittedAt ? when(b.submittedAt, now) : "—"}</dd>
          <dt>Verdict</dt><dd>${b.verdictAt ? esc(b.verdict) + (b.cause !== "none" ? ` · ${esc(b.cause.replace(/_/g, " "))}` : "") : "not yet"}</dd>
          <dt>Validator note</dt><dd>${b.note ? esc(b.note) : "—"}</dd>
          <dt>Adjudication attempts</dt><dd>${b.attempts}</dd>
          <dt>Appeal window ends</dt><dd>${b.appealWindowEnds ? when(b.appealWindowEnds, now) : "—"}</dd>
        </dl>
        <p class="note4">Evidence is judged only after its hash is checked against the commitment. Hash mismatch is a provisional breach; unreachable evidence is retried, then void. Validators read the artifact as untrusted data.</p>
      </section>

      <section aria-labelledby="h-set">
        <h2 id="h-set" class="h4">Settlement</h2>
        ${settlement.credited ? `
        <dl class="facts">
          <dt>Credited to principal</dt><dd>${money(settlement.credited.principal)}</dd>
          <dt>Credited to agent</dt><dd>${money(settlement.credited.agent)}</dd>
          <dt>Credited to treasury</dt><dd>${money(settlement.credited.treasury)}</dd>
        </dl>
        <p class="note4">${esc(settlement.note)}. This screen never says funds were received: a transfer is only real once it is verified on the host chain.</p>` : `<p class="note4">${esc(settlement.note)}.</p>`}
      </section>

      <section aria-labelledby="h-terms">
        <h2 id="h-terms" class="h4">Agreed terms</h2>
        <p class="note4">Both parties must submit this exact string. It cannot change after proposal.</p>
        <pre class="terms" tabindex="0" aria-label="Canonical terms"><code>${esc(JSON.stringify(JSON.parse(terms), null, 2))}</code></pre>
      </section>

      ${fixtureControls(c)}
    </div>
  </div>`;
  wireActions(c, b, terms);
  wireFixture(c);
}

function actions(b: Bond, p: Persona, isAgent: boolean, isPrincipal: boolean, now: number): string {
  const nope = (t: string) => `<p class="note4">${t}</p>`;
  const who = `Acting as <b>${esc(p.label)}</b>.`;
  switch (b.state) {
    case "PROPOSED":
      return isAgent ? `
        <form class="stack4" data-act="accept">
          <p class="note4">${who} Review the terms below. The SDK refuses to sign if they differ from what you enter here.</p>
          <label class="field4"><span>Highest premium you will pay (test-ETH)</span><input name="max" inputmode="decimal" value="${moneyBare(b.premium)}" autocomplete="off"></label>
          <label class="check4"><input type="checkbox" name="ok" required> <span>I have read the agreed terms and the acceptance criteria.</span></label>
          <button class="button4 button4--primary" type="submit">Accept these terms</button>
        </form>` : nope(`Waiting for the named agent to accept. ${who}`);
    case "ACCEPTED":
      return isAgent ? `<form data-act="fund" class="stack4"><p class="note4">${who} Funding locks ${money(b.faceValue)} collateral and pays the ${money(b.premium)} premium in one transaction. The amount is exact.</p><button class="button4 button4--primary" type="submit">Fund ${moneyBare(b.faceValue + b.premium)} test-ETH</button></form>` : nope(`Waiting for the agent to fund. ${who}`);
    case "ACTIVE": {
      const parts: string[] = [];
      if (isAgent && !b.artifactUrl) parts.push(`
        <form class="stack4" data-act="evidence">
          <p class="note4">${who} One submission per bond. The URL must sit under the trusted origin; the content you paste is hashed here and committed.</p>
          <label class="field4"><span>Artifact URL</span><input name="url" value="https://artifacts.example/${esc(b.taskRef)}.json" autocomplete="off" spellcheck="false"></label>
          <label class="field4"><span>Artifact text (hashed in your browser)</span><textarea name="text" rows="4" spellcheck="false">{"ref":"${esc(b.taskRef)}","status":"complete"}</textarea></label>
          <button class="button4 button4--primary" type="submit">Commit evidence</button>
        </form>`);
      const late = now > b.deadline;
      parts.push(`<form data-act="verdict" class="stack4"><p class="note4">${b.artifactUrl || late ? "Anyone may request adjudication." : "Adjudication opens once evidence is committed or the deadline passes."}</p><button class="button4" type="submit" ${b.artifactUrl || late ? "" : "disabled"}>Request verdict</button></form>`);
      return parts.join("");
    }
    case "PROVISIONAL": {
      const open = now <= b.appealWindowEnds;
      return `<p class="note4">Provisional verdict: <b>${esc(b.verdict)}</b>. ${open ? "The appeal window is open." : "The appeal window has closed."}</p>
        <div class="row4">
          <form data-act="appeal"><button class="button4" type="submit" ${open && (isAgent || isPrincipal) ? "" : "disabled"}>Appeal (once)</button></form>
          <form data-act="finalize"><button class="button4 button4--primary" type="submit" ${open ? "disabled" : ""}>Finalise</button></form>
        </div>
        ${!open ? "" : `<p class="note4">${isAgent || isPrincipal ? "" : "Only a party can appeal. "}Finalising unlocks after the window ends. ${who}</p>`}`;
    }
    case "APPEALED":
      return `<form data-act="verdict" class="stack4"><p class="note4">Appeal filed. The next adjudication is final.</p><button class="button4 button4--primary" type="submit">Run the appeal adjudication</button></form>`;
    case "CANCELLED":
      return nope("This bond was cancelled before funding. Nothing was locked.");
    default:
      return `<form data-act="withdraw" class="stack4"><p class="note4">${who} Credits sit in the contract until withdrawn. Withdrawing debits your balance first, then asks the contract to transfer.</p><button class="button4" type="submit">Withdraw my claimable balance</button><output class="claimable" data-claimable></output></form>`;
  }
}

function wireActions(c: Ctx, b: Bond, terms: string): void {
  const cl = c.s.client();
  const run = async (label: string, fn: () => Promise<unknown>, done: string) => {
    c.say(`${label}…`);
    try { await fn(); c.say(done, "ok"); }
    catch (e) { const g = e instanceof GenBondsError ? e : null; c.say(`Refused${g ? " (" + g.code + ")" : ""}: ${g?.message ?? String(e)}`, "error"); }
    c.rerender();
  };
  const form = (n: string) => c.host.querySelector<HTMLFormElement>(`[data-act="${n}"]`);
  const on = (n: string, fn: (f: FormData) => void) => form(n)?.addEventListener("submit", (e) => { e.preventDefault(); fn(new FormData(e.target as HTMLFormElement)); });

  on("accept", (f) => run("Accepting", () => cl.acceptBond(b.id, {
    principal: b.principal, taskRef: b.taskRef, criteria: b.criteria, faceValue: b.faceValue, deadline: b.deadline,
    maxPremium: toWei(String(f.get("max"))),
  }), "Terms accepted. The bond now waits for funding."));
  on("fund", () => run("Funding", () => cl.fundBond(b.id), "Funded. Collateral and premium are locked in the contract."));
  on("evidence", (f) => run("Committing evidence", () => cl.submitEvidence({ bondId: b.id, url: String(f.get("url")).trim(), text: String(f.get("text")) }), "Evidence committed with its hash."));
  on("verdict", () => run("Requesting verdict", () => c.s.client(PERSONAS.find((p) => p.role === "keeper")!).requestVerdict(b.id), "Verdict recorded."));
  on("appeal", () => run("Appealing", () => cl.appeal(b.id), "Appeal filed."));
  on("finalize", () => run("Finalising", () => c.s.client(PERSONAS.find((p) => p.role === "keeper")!).finalize(b.id), "Finalised. Amounts are credited, not yet withdrawn."));
  const out = c.host.querySelector<HTMLOutputElement>("[data-claimable]");
  if (out) void cl.claimable(c.s.persona.address).then((v) => { out.textContent = `Claimable: ${money(v)}`; });
  on("withdraw", () => run("Withdrawing", async () => {
    const v = await cl.claimable(c.s.persona.address);
    if (v === 0n) throw new GenBondsError("INSUFFICIENT_CLAIMABLE", "nothing claimable for this persona");
    await cl.withdraw(v);
  }, "Withdrawal submitted. In this fixture there is no host chain to confirm it; on a network, verify receipt there."));
  void terms;
}

function fixtureControls(c: Ctx): string {
  const w = c.s.world;
  return `<details class="fixture4" data-fixture>
    <summary>Fixture controls (not part of the product)</summary>
    <p class="note4">These move the simulated clock and script the simulated validators. They do not exist on a real deployment.</p>
    <div class="row4">
      <button class="button4" type="button" data-adv="3600">+1 hour</button>
      <button class="button4" type="button" data-adv="90000">+25 hours</button>
      <button class="button4" type="button" data-adv="864000">+10 days</button>
    </div>
    <label class="field4"><span>Next validator verdict</span>
      <select data-script>
        <option value="honored" ${w.script.verdict === "honored" ? "selected" : ""}>honoured</option>
        <option value="breached" ${w.script.verdict === "breached" ? "selected" : ""}>breached</option>
        <option value="indeterminate" ${w.script.verdict === "indeterminate" ? "selected" : ""}>indeterminate (evidence unavailable)</option>
      </select></label>
  </details>`;
}
function wireFixture(c: Ctx): void {
  c.host.querySelectorAll<HTMLButtonElement>("[data-adv]").forEach((btn) => btn.addEventListener("click", () => {
    c.s.world.advance(Number(btn.dataset.adv)); c.say(`Fixture clock advanced.`, "ok"); c.rerender();
  }));
  c.host.querySelector<HTMLSelectElement>("[data-script]")?.addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value as "honored" | "breached" | "indeterminate";
    c.s.world.script = { verdict: v, cause: v === "indeterminate" ? "evidence_unavailable" : "none" };
    c.say("Next simulated verdict set.", "ok");
  });
}

// -------------------------------------------------------------------- create

export async function create(c: Ctx): Promise<void> {
  const cl = c.s.client();
  const agents = PERSONAS.filter((p) => p.role === "agent");
  c.host.innerHTML = `
  <header class="page4__head"><h1 class="page4__title">New bond</h1>
    <p class="page4__lede">Define the task, read the quote, propose. The named agent then accepts the identical terms and funds the bond. Nothing is paid until both have acted.</p></header>
  <div class="create4">
    <form class="stack4" data-create novalidate>
      <label class="field4"><span>Agent</span><select name="agent">${agents.map((a) => `<option value="${a.address}">${esc(a.label)}</option>`).join("")}</select></label>
      <label class="field4"><span>Task reference</span><input name="ref" value="recon-may-1" maxlength="64" autocomplete="off"></label>
      <label class="field4"><span>Acceptance criteria <em data-crit-count></em></span>
        <textarea name="criteria" rows="5" spellcheck="true">Reconcile the April ledger export against the bank feed. Every unmatched line must be listed with its amount, and the total variance must be stated to the cent.</textarea>
        <small>Write what a stranger could check. These words become the only standard validators apply, and they cannot be edited later.</small></label>
      <div class="split4">
        <label class="field4"><span>Face value (test-ETH)</span><input name="face" inputmode="decimal" value="10" autocomplete="off"></label>
        <label class="field4"><span>Time allowed · <b data-hours-label>24 h</b></span><input name="hours" type="range" min="3" max="336" value="24"></label>
      </div>
      <label class="field4"><span>Difficulty estimate (advisory)</span>
        <select name="mult">${[100, 125, 150, 175, 200, 250, 300, 400].map((m) => `<option value="${m}" ${m === 150 ? "selected" : ""}>${(m / 100).toFixed(2)}×</option>`).join("")}</select>
        <small>The contract scores difficulty by validator consensus when you propose, and may disagree with this.</small></label>
      <button class="button4 button4--primary" type="submit">Propose to the agent</button>
    </form>
    <aside class="quote4" aria-labelledby="h-q">
      <h2 id="h-q" class="h4">Quote</h2>
      <div data-quote aria-live="polite"></div>
    </aside>
  </div>`;
  const form = c.host.querySelector<HTMLFormElement>("[data-create]")!;
  const quoteHost = c.host.querySelector<HTMLElement>("[data-quote]")!;
  const read = () => {
    const f = new FormData(form);
    return { agent: String(f.get("agent")), ref: String(f.get("ref")).trim(), criteria: String(f.get("criteria")),
      face: toWei(String(f.get("face"))), hours: Number(f.get("hours")), mult: Number(f.get("mult")) };
  };
  let seq = 0;
  const requote = async () => {
    const v = read(); const mine = ++seq;
    form.querySelector("[data-hours-label]")!.textContent = v.hours >= 48 ? `${Math.round(v.hours / 24)} d` : `${v.hours} h`;
    const len = v.criteria.trim().length;
    form.querySelector("[data-crit-count]")!.textContent = len < MIN_CRIT ? `(${MIN_CRIT - len} more characters needed)` : "";
    if (v.face <= 0n) { quoteHost.innerHTML = `<p class="note4">Enter a face value to see the price.</p>`; return; }
    const q = await cl.getQuote({ agent: v.agent, faceValue: v.face, durationHours: v.hours, riskMult: v.mult });
    if (mine !== seq) return;
    const mirror = localQuote({ agent: v.agent, faceValue: v.face, durationHours: v.hours, riskMult: v.mult }, q.lossRateBps);
    const agree = mirror.premium === q.premium;
    const prior = await cl.priceOfTrust(v.agent);
    const newcomer = await cl.priceOfTrust("0x" + "0".repeat(40));
    quoteHost.innerHTML = `
      <p class="quote4__big" data-tone="${q.declinable ? "claim" : "live"}">${q.declinable ? "Declined" : bps(q.premiumBps)}<small>${q.declinable ? "risk exceeds appetite" : "of face value"}</small></p>
      <dl class="facts facts--tight">
        <dt>Premium</dt><dd>${money(q.premium)}</dd>
        <dt>Agent locks</dt><dd>${money(q.collateral)} <small>100%</small></dd>
        <dt>Pool exposure</dt><dd>0 <small>pool-backed bonds are disabled in v4.0</small></dd>
        <dt>Record</dt><dd>${bps(q.lossRateBps)} implied failure <small>${prior.evidenced ? prior.effectiveSettlements + " settlements" : "no history"}</small></dd>
        <dt>Duration load</dt><dd>${bps(q.durationLoadBps)}</dd>
        <dt>Difficulty</dt><dd>${(q.riskMult / 100).toFixed(2)}× <small>advisory</small></dd>
        <dt>Unproven agent</dt><dd>${bps(newcomer.lossRateBps)} implied failure <small>the prior</small></dd>
      </dl>
      <p class="note4">The premium is the price of adjudication and of a public record in this pilot structure; breach compensation comes from the agent's own collateral. ${agree ? "Contract quote and local mirror agree." : "Contract and local mirror disagree: trust the contract."}</p>`;
  };
  form.addEventListener("input", () => void requote());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = read();
    c.say("Proposing…");
    try {
      const principal = c.s.client(PERSONAS.find((p) => p.role === "principal")!);
      const deadline = c.s.now() + v.hours * 3600;
      const { id } = await principal.proposeBond({ task: { taskRef: v.ref, criteria: v.criteria, faceValue: v.face, deadline }, agent: v.agent });
      c.s.setPersona("meridian");
      c.say(`Proposed as bond ${id}. Switch to the agent to accept.`, "ok");
      c.go(`#/bonds/${id}`);
    } catch (err) {
      const g = err instanceof GenBondsError ? err : null;
      c.say(`Refused${g ? " (" + g.code + ")" : ""}: ${g?.message ?? String(err)}`, "error");
    }
  });
  await requote();
}

// -------------------------------------------------------------------- agents

export async function agents(c: Ctx, address?: string): Promise<void> {
  const cl = c.s.client();
  const list = PERSONAS.filter((p) => p.role === "agent");
  if (!address) {
    const recs = await Promise.all(list.map(async (a) => ({ a, r: await cl.priceOfTrust(a.address) })));
    c.host.innerHTML = `
    <header class="page4__head"><h1 class="page4__title">Agents</h1>
      <p class="page4__lede">The price of an agent's word, from its settled record. Outcomes below were produced by the in-browser fixture, not a network.</p></header>
    <table class="ledger4 ledger4--agents"><caption class="sr">Agents and their records</caption>
    <thead><tr><th scope="col">Agent</th><th scope="col" class="num">Implied failure</th><th scope="col" class="num">Settlements</th><th scope="col" class="num">Bonds</th><th scope="col" class="num">Live exposure</th></tr></thead>
    <tbody>${recs.map(({ a, r }) => `<tr><th scope="row"><a href="#/agents/${a.address}">${esc(a.label)}</a></th>
      <td data-label="Implied failure" class="num">${bps(r.lossRateBps)}</td><td data-label="Settlements" class="num">${r.evidenced ? r.effectiveSettlements : "none"}</td>
      <td data-label="Bonds" class="num">${r.bondsBound}</td><td data-label="Live exposure" class="num">${moneyBare(r.liveExposure)}</td></tr>`).join("")}</tbody></table>`;
    return;
  }
  const a = PERSONAS.find((p) => p.address.toLowerCase() === address.toLowerCase());
  if (!a) { c.host.innerHTML = `<p class="empty4">Unknown agent. <a href="#/agents">Back</a>.</p>`; return; }
  const r = await cl.priceOfTrust(a.address);
  const fresh = await cl.priceOfTrust("0x" + "0".repeat(40));
  const bonds = sortBonds((await cl.book(0, 50)).bonds).filter((b) => b.agent.toLowerCase() === a.address.toLowerCase());
  const q = await cl.getQuote({ agent: a.address, faceValue: 10n ** 19n, durationHours: 24, riskMult: 100 });
  const qNew = await cl.getQuote({ agent: "0x" + "0".repeat(40), faceValue: 10n ** 19n, durationHours: 24, riskMult: 100 });
  const verified = bonds.filter((b) => ["HONORED", "BREACHED"].includes(b.state)).length;
  c.host.innerHTML = `
  <p class="crumb"><a href="#/agents">Agents</a></p>
  <header class="page4__head"><h1 class="page4__title">${esc(a.label)}</h1></header>
  <dl class="money4">
    <div><dt>Implied failure rate</dt><dd>${bps(r.lossRateBps)}</dd></div>
    <div><dt>Effective settlements</dt><dd>${r.evidenced ? r.effectiveSettlements : "none"}</dd></div>
    <div><dt>Distinct principals</dt><dd>${r.distinctPrincipals}</dd></div>
    <div><dt>Live exposure, test-ETH</dt><dd>${moneyBare(r.liveExposure)}</dd></div>
  </dl>
  <section aria-labelledby="h-cmp"><h2 id="h-cmp" class="h4">Established versus new</h2>
    <p class="note4">The same 10 test-ETH, 24 hour task at 1.00× difficulty.</p>
    <table class="ledger4 ledger4--tight"><thead><tr><th scope="col"></th><th scope="col" class="num">Implied failure</th><th scope="col" class="num">Premium</th></tr></thead><tbody>
      <tr><th scope="row">${esc(a.label)}</th><td class="num">${bps(q.lossRateBps)}</td><td class="num">${bps(q.premiumBps)}</td></tr>
      <tr><th scope="row">Unproven agent</th><td class="num">${bps(fresh.lossRateBps)}</td><td class="num">${bps(qNew.premiumBps)}</td></tr></tbody></table></section>
  <section aria-labelledby="h-hist"><h2 id="h-hist" class="h4">History</h2>
    <p class="note4">${verified} contract-final outcomes in the fixture (honoured or breached). Imported or external records would be shown separately; none exist here. Void bonds do not move the record.</p>
    ${bonds.length ? `<ul class="hist">${bonds.map((b) => `<li><a href="#/bonds/${b.id}"><span class="id4">${String(b.id).padStart(4, "0")}</span> ${esc(b.taskRef)}</a> ${stateChip(b.state)} <span class="num">${moneyBare(b.faceValue)}</span></li>`).join("")}</ul>` : `<p class="empty4">No bonds yet.</p>`}</section>`;
}

// ---------------------------------------------------------------- developers

export function developers(c: Ctx): void {
  const code = `import { GenBondsClient } from "./src/sdk/index.ts"; // in-repo; not yet published as a package

const principal = new GenBondsClient(transportFor(principalAccount));
const agent     = new GenBondsClient(transportFor(agentAccount));

// 1. Read a quote. The contract is authoritative.
const quote = await principal.getQuote({ agent: AGENT, faceValue, durationHours: 24 });

// 2. Principal proposes. Premium is fixed by contract consensus scoring.
const { id } = await principal.proposeBond({ agent: AGENT, task: { taskRef, criteria, faceValue, deadline } });

// 3. Agent accepts only if the on-chain terms match what it expected.
await agent.acceptBond(id, { principal: PRINCIPAL, taskRef, criteria, faceValue, deadline, maxPremium });

// 4. Agent funds (exactly face + premium) and later commits evidence.
await agent.fundBond(id);
await agent.submitEvidence({ bondId: id, url, text });

// 5. Anyone drives adjudication and finality.
await anyone.requestVerdict(id);     // provisional
await anyone.finalize(id);           // after the appeal window
const s = await anyone.settlement(id); // credited, never "received"`;
  const rows: Array<[string, string, string]> = [
    ["getQuote / localQuote", "implemented · tested", "Contract quote and pure local mirror; tested equal."],
    ["proposeBond", "implemented · tested", "Principal proposes terms to a named agent."],
    ["acceptBond", "implemented · tested", "Requires an expectation; refuses before signing on any mismatch."],
    ["fundBond", "implemented · tested", "Exact value, idempotent."],
    ["submitEvidence", "implemented · tested", "URL origin check, SHA-256 commitment."],
    ["requestVerdict, appeal, finalize", "implemented · tested", "Provisional verdict, one appeal, bounded window."],
    ["settlement, withdraw, recreditBounced", "implemented · tested", "Credit versus withdrawal kept distinct."],
    ["getBond, getTerms, book, claimable, priceOfTrust, accounting, status", "implemented · tested", "Reads."],
    ["GenLayerTransport", "implemented · unverified", "Not run against any deployed v4 contract."],
    ["Relayed signed acceptance", "proposed", "Needs signature primitives verified on the target runtime."],
    ["Pool-backed bonds, underwriting shares", "proposed · gated", "Designed; compiled out of v4.0."],
    ["Event indexing", "proposed", "Not built."],
  ];
  const codes: Array<[string, string]> = [
    ["PAUSED", "Contract paused: new risk and adjudication halted; withdrawals still work."], ["NOT_PARTY", "Caller is not the named party."],
    ["TERMS_MISMATCH", "Terms differ from the proposal or the caller's expectation."], ["WRONG_STATE", "Step already done or not yet reachable."],
    ["WRONG_VALUE", "Funding value must equal face + premium exactly."], ["INVALID_INPUT", "Input outside contract bounds."],
    ["DECLINED", "Priced out: premium would reach the 50% cap."], ["EVIDENCE_REJECTED", "Origin or hash rule failed, or evidence already committed."],
    ["WINDOW", "Too early or too late: deadline, appeal window, resume delay."], ["INSUFFICIENT_CLAIMABLE", "Withdrawal exceeds credited balance."],
    ["UNKNOWN_BOND", "No such bond."], ["NO_SIGNER", "Read-only client."], ["CONTRACT_REVERT", "Any other revert, raw message preserved."],
  ];
  c.host.innerHTML = `
  <header class="page4__head"><h1 class="page4__title">Developers</h1>
    <p class="page4__lede">One TypeScript client, one method per contract call, no server in between. This page lists only what exists, and marks what is proposed.</p></header>
  <section aria-labelledby="h-env"><h2 id="h-env" class="h4">Environments</h2>
    <table class="ledger4 ledger4--tight"><thead><tr><th scope="col">Environment</th><th scope="col">Status</th><th scope="col">What it proves</th></tr></thead><tbody>
      <tr><th scope="row">Fixture (this browser)</th><td>available</td><td>UI and SDK flows. Parity-tested against the contract source. No contract, no network, no value.</td></tr>
      <tr><th scope="row">Stub runtime (CI)</th><td>available</td><td>Contract logic and accounting. Not GenVM, not consensus.</td></tr>
      <tr><th scope="row">GenLayer test network</th><td>not deployed</td><td>Nothing yet. v4 has not been deployed anywhere.</td></tr>
      <tr><th scope="row">Mainnet / real funds</th><td>disabled</td><td>Requires security review, settlement verification and legal clearance.</td></tr></tbody></table></section>
  <section aria-labelledby="h-qs"><h2 id="h-qs" class="h4">Workflow</h2><pre class="terms terms--full" tabindex="0" aria-label="SDK workflow example"><code>${esc(code)}</code></pre></section>
  <section aria-labelledby="h-api"><h2 id="h-api" class="h4">Surface and status</h2>
    <table class="ledger4 ledger4--tight"><thead><tr><th scope="col">Method</th><th scope="col">Status</th><th scope="col">Note</th></tr></thead><tbody>
    ${rows.map(([a, b, d]) => `<tr><th scope="row"><code>${esc(a)}</code></th><td data-label="Status"><span class="chip4 chip4--${b.startsWith("implemented · tested") ? "clean" : b.startsWith("implemented") ? "live" : "quiet"}">${esc(b)}</span></td><td data-label="Note">${esc(d)}</td></tr>`).join("")}</tbody></table></section>
  <section aria-labelledby="h-auth"><h2 id="h-auth" class="h4">Authentication and identity</h2>
    <p class="prose4">Authentication is the chain's transaction signature, seen by the contract as the sender. The agent and the principal are named in the terms; a breach can only credit the principal named there. There is no administrator who can choose an outcome. A guardian can pause new risk; resuming needs the owner's written review, a 24 hour delay and the guardian's confirmation.</p></section>
  <section aria-labelledby="h-err"><h2 id="h-err" class="h4">Errors</h2>
    <dl class="facts">${codes.map(([k, v]) => `<dt><code>${k}</code></dt><dd>${esc(v)}</dd>`).join("")}</dl></section>
  <section aria-labelledby="h-ctr"><h2 id="h-ctr" class="h4">Contract reference</h2>
    <p class="prose4"><code>contracts/GenBondsV4.py</code>, version string <code>genbonds-v4.0.0-collateral-only</code>. A version string is a label, not proof of bytecode: compare a source hash out of band. States: proposed, accepted, active, provisional, appealed, then honoured, breached, void or cancelled. Native value transfer and evidence hashing are written from documentation and unverified on a live runtime.</p></section>`;
}
