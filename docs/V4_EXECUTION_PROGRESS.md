# V4 execution progress

Branch: `claude/intelligent-ramanujan-a443r7` · Baseline: `47e7028` · Resume: read this file, continue at the first task not marked `passed`.

| # | Task | Status | Acceptance | Commit | Evidence |
| --- | --- | --- | --- | --- | --- |
| M0 | Baseline: repo + handover inspection, fix test imports & linter, repro defects, screenshots | **passed** | `npm test` green; V3 defects reproduced; screenshots at 5 widths | see git log | `npm test` → linter ok, 50 vectors ok, onchain ok, 21 py ok; `python3 tests/test_v3_findings.py` 10/10 reproduce; `docs/screenshots/baseline/` |
| M1 | Architecture reconciliation (decisions, state machine, invariants) | pending | `V4_ARCHITECTURE_DECISION_REVIEW.md` with each decision marked approved / proposed | | |
| M2 | Contract v4: collateral-only lifecycle, accounting, agreements, evidence, disputes, pause, settlement | pending | all v4 tests pass; conservation invariant fuzzed | | |
| M3 | SDK + adapters | pending | typed SDK, tests against harness-fed fixtures | | |
| M4 | Design + frontend | pending | brand tokens preserved; 5 widths screenshot-reviewed | | |
| M5 | E2E QA (a11y, responsive, motion) | pending | `UI_TEST_REPORT.md` | | |
| M6 | Pilot / sponsorship docs, final review | pending | docs reflect evidence only | | |

## Known blockers / limits (carried)

- No handover/audit docs existed in repo; findings re-derived from source.
- Network egress to GenLayer docs/Studionet blocked in this environment → deployed-bytecode and live-network claims cannot be re-verified here. Native transfer API (`gl.get_contract_at(addr).emit_transfer`, `self.balance`) is taken from the genlayer-dapp skill reference, **not verified on the target runtime**.
- The 8 design-skill repositories are not reachable until `add_repo` grants access (see M4).
- Founder approval pending for policy decisions (see M1).

## Next exact action

Write `docs/V4_ARCHITECTURE_DECISION_REVIEW.md`, then implement `contracts/GenBondsV4.py`.
