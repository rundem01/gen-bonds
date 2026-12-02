# UI test report

Environment: Chromium via Playwright in the sandbox; fonts fall back (Google Fonts blocked).

- **Screenshots** (`docs/screenshots/v4/`): all routes × widths 320/375/768/1024/1440; no horizontal overflow, no console errors.
- **Flow** (`tests/e2e/flow.cjs`): 14 checks passed, including a keyboard-only path and persona switching.
- **axe-core** (`tests/e2e/axe.cjs`): 0 violations on 7 routes × light/dark, after fixing: bone-3 text contrast, claim-on-dark chip, light brass chip, missing h1/landmarks, nested `<main>`.
- **Reduced motion:** styles honour `prefers-reduced-motion`; checked by CSS inspection, not an automated assertion.

## Limits
axe finds a subset of WCAG issues. No manual screen reader, real device, Safari/Firefox, or slow-network testing. Fixture data only.
