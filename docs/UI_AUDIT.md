# UI audit (v3 baseline → v4)

Baseline screenshots: `docs/screenshots/baseline/`. Findings from reviewing v3 at 320–1440 px:

- One page mixed the simulation and marketing; no route for a counterparty to inspect a specific bond.
- Secondary text used `--bone-3` (#6f7a79) on dark plates: below WCAG AA for body text.
- No landmarks or skip link; `<main>` provided by index.html with no h1 in some states.
- Fixtures/simulated data were not clearly disclosed to a reader.
- Claim/brass chips had weak contrast, particularly in light theme.
- No keyboard-first path to create or inspect an agreement; no states for empty/error.
- v3 pricing semantics and brand palette are sound and were kept.

Addressed in v4: see `UI_IMPLEMENTATION_NOTES.md` and `UI_TEST_REPORT.md`.
