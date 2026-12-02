/** Hash router, nav state, persona switcher and the shared status line. */
import { session, PERSONAS, type Session } from "./session.ts";
import * as views from "./views.ts";
import { esc } from "./ui.ts";

const TITLES: Record<string, string> = {
  "": "Instrument", underwrite: "Underwriting", bonds: "Bonds", new: "New bond", agents: "Agents", developers: "Developers",
};

export function initWorkspace(app: HTMLElement): void {
  const v4 = app.querySelector<HTMLElement>("[data-view='v4']")!;
  const homeEl = app.querySelector<HTMLElement>("[data-view='home']")!;
  const underEl = app.querySelector<HTMLElement>("[data-view='underwrite']")!;
  const status = app.querySelector<HTMLElement>("[data-status]")!;
  const personaHost = app.querySelector<HTMLElement>("[data-persona]")!;
  let sess: Session | null = null;
  let rendering = 0;

  const say = (message: string, tone: "ok" | "error" = "ok") => {
    status.textContent = message;
    status.dataset.tone = tone;
    status.hidden = message === "";
  };

  const parse = () => {
    const raw = location.hash.replace(/^#\/?/, "");
    const [path = "", query = ""] = raw.split("?");
    const parts = path.split("/").filter(Boolean);
    return { parts, params: new URLSearchParams(query) };
  };

  const renderPersona = () => {
    if (!sess) return;
    personaHost.innerHTML = `<label class="persona"><span>Acting as</span>
      <select data-persona-select aria-label="Fixture persona">${PERSONAS.map((p) =>
        `<option value="${p.key}" ${p.key === sess!.persona.key ? "selected" : ""}>${esc(p.label)} · ${p.role}</option>`).join("")}</select></label>`;
    personaHost.querySelector("select")!.addEventListener("change", (e) => {
      sess!.setPersona((e.target as HTMLSelectElement).value);
      say("");
      void route(false);
    });
  };

  async function route(moveFocus = true): Promise<void> {
    const my = ++rendering;
    const { parts, params } = parse();
    const section = parts[0] ?? "";
    const isV3 = section === "" || section === "underwrite";
    homeEl.hidden = section !== "";
    underEl.hidden = section !== "underwrite";
    v4.hidden = isV3;
    app.querySelectorAll<HTMLAnchorElement>("[data-nav]").forEach((a) => {
      if (a.dataset.nav === section) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.title = `${TITLES[section] ?? "GenBonds"} · GenBonds`;
    personaHost.hidden = isV3;
    if (isV3) { if (moveFocus) window.scrollTo(0, 0); return; }

    sess ??= await session();
    if (my !== rendering) return;
    renderPersona();
    const ctx: views.Ctx = {
      s: sess, host: v4, say,
      go: (h) => { if (location.hash === h) void route(false); else location.hash = h; },
      rerender: () => void route(false),
    };
    try {
      if (section === "bonds" && parts[1]) await views.detail(ctx, Number(parts[1]));
      else if (section === "bonds") await views.explorer(ctx, params);
      else if (section === "new") await views.create(ctx);
      else if (section === "agents") await views.agents(ctx, parts[1]);
      else if (section === "developers") views.developers(ctx);
      else v4.innerHTML = `<p class="empty4">No such page. <a href="#/">Back to the instrument</a>.</p>`;
    } catch (error) {
      v4.innerHTML = `<p class="empty4" role="alert">This view failed to load: ${esc(String((error as Error)?.message ?? error))}</p>`;
    }
    if (my !== rendering) return;
    if (moveFocus) {
      const h1 = v4.querySelector<HTMLElement>("h1");
      if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
      window.scrollTo(0, 0);
    }
  }

  window.addEventListener("hashchange", () => void route(true));
  void route(false);
}
