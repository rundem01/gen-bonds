# UI implementation notes

Stack: Vite + TypeScript, no framework. `src/v4/{ui,session,views,app}.ts`; `src/main.ts` template; `src/styles.css` v4 section. Hash router; a Store feeds views; all data flows through `src/sdk` (fixture transport in the sandbox).

## Skills and reference log (honest)
Read and applied (as guidance): frontend-design, impeccable craft floor, Emil Kowalski motion rules, Vercel web interface guidelines, interface-design intent. Repos accessed through `add_repo` and read as text.
**Not run:** any external linters/tools shipped with those repos, shadcn component installs (not needed: no React), any third-party install script. A formal Vercel-guidelines pass and an Emil-style motion review were done by reading the code against the rules, not by tooling; findings were fixed (focus-visible, tabular-nums, aria-live, reduced motion).

## Key decisions
- Fixture disclosure is part of the layout, not a footnote.
- Terms are shown verbatim (canonical string) so both parties read what they accept.
- v3 simulation retained under Underwrite, labelled disabled in v4.0.

## Known gaps
Web fonts unverified in sandbox; no live transport; no manual screen-reader pass.
