# V4 test plan and current results

Run everything: `npm test` (typecheck separately: `npm run typecheck`; browser: `npm run test:e2e`, plus `tests/e2e/shots.cjs` and `axe.cjs`, which need Playwright from the global install).

| Layer | Command / file | Covers | Result at last run |
| --- | --- | --- | --- |
| Deploy-hazard lint | `scripts/check_contract.py` | line-1 runtime, no 2-arg `.get`, no staticmethod, no dict/list returns, both contracts | ok |
| Pricing parity | TS vectors (50) + 21 py pricing tests | v3 pricing unchanged | ok |
| v3 defects | `tests/test_v3_findings.py` | 10 reproductions (document why v4 changed) | 10/10 reproduce |
| Contract v4 | `tests/test_v4.py` | lifecycle, auth, evidence, appeals, pause, pull payments, conservation fuzz | 0 failed |
| SDK | `tests/sdk.test.ts` via `tests/sdk_bridge.py` | 13 checks against the real contract source | pass |
| Fixture parity | `tests/fixture-parity.test.ts` | fixture transport agrees with contract on 4 lifecycles + failure codes; fails if fixture mutated | pass |
| Browser flow | `tests/e2e/flow.cjs` | 14 checks incl. keyboard path | pass |
| Accessibility | `tests/e2e/axe.cjs` | axe-core, 7 routes × light/dark | 0 violations |
| Visual | `tests/e2e/shots.cjs` | 5 widths, no overflow / console errors | pass |

## Not covered
Live GenVM execution, consensus disagreement behaviour, real LLM adjudication quality, `GenLayerTransport`, screen-reader manual testing, real-device testing, web fonts (blocked in sandbox).
Tests were not weakened and no numeric expectation was changed; where a test expectation was wrong it was corrected with the reason recorded in the progress log history (loss threshold; fuzz tolerates "declined").
