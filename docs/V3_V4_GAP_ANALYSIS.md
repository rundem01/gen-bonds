# GenBonds v3 → v4 gap analysis

Baseline: commit `47e7028` (`main`), contract `contracts/GenBonds.py` (822 lines).
Dev branch: `claude/intelligent-ramanujan-a443r7`.

## Evidence classes (used throughout)

| Tag | Meaning |
| --- | --- |
| **SRC** | Read directly from source, line cited. |
| **REPRO** | Reproduced by an executable test against the real source in the stub runtime (`tests/test_v3_findings.py`). Proves logic, **not** GenVM behaviour. |
| **NUM** | Numerical counter-example from the pure pricing functions. |
| **LIVE** | Observed on a network. Only `tests/onchain.test.ts` readings (Studionet tx `0x8cd1b6ea…a274e`) exist; they were *not* re-verified here (no network egress to Studionet from this environment). |

## What exists, what is simulated, what is verified

| Area | State | Evidence |
| --- | --- | --- |
| Pricing core (loss rate, loads, premium, collateral) | Works; deterministic; mirrored in `src/core/pricing.ts` | 50 vectors + 21 Python tests pass |
| Bind / settle / ledger | Implemented in v3 with defects below | SRC, REPRO |
| Frontend market, book, loss histogram | **Simulated** (`src/core/simulator.ts`); header badge says "simulated market" | SRC |
| Frontend live adapter | Reads chain through genlayer-js; wallet connect | SRC `src/core/live.ts` |
| Deployed bytecode == source | **Unverified.** `version()` returns `genbonds-flat-storage-v4` while the file header said `v0.3.0` (two labels, neither a bytecode hash) | SRC L1, L316; REPRO V3_02 |
| On-chain pricing parity | Two readings pinned from Studionet | LIVE (historical, not re-run) |
| Value leaving the contract | **Not implemented** | SRC (no `emit_transfer`), REPRO V3_06 |

No handover / audit / spec documents were present in the repository (only `docs/ARCHITECTURE.md`, `README.md`, `PITCH.md`, `SUBMISSION.md`). The brief's "C1–C3" labels could not be matched to any document; the findings below are numbered independently (V3-xx) from source.

## Findings

Severity is for a deployment holding real value. "Verified" = REPRO or NUM.

| ID | Sev | Finding | Where | Evidence |
| --- | --- | --- | --- | --- |
| V3-03 | **Critical** | Principal is chosen by the obligor and never consents; deadline is unchecked (may be in the past). One operator with two addresses binds, never delivers, `settle()` pays face value to the "principal"; the pool funds the uncollateralised share. | `bind` L494–577, `settle` L643–661, `_resolve` L772–777 | REPRO |
| V3-04 | **Critical** | Underwriter share accounting is absent. A loss lowers `pool_capital` but not `underwriter_stake`; first underwriter to `unstake` exits whole, last cannot exit. | `stake/unstake` L465–488, `_resolve` L775–778 | REPRO |
| V3-05 | **High** | Premiums are added to `pool_capital` but no underwriter can ever claim them (`unstake` ≤ principal). Profit is unreachable. | L767, L472–488 | REPRO |
| V3-06 | **High** | No path moves value out. `deposit` is payable; settlement credits an internal ledger only. Funds are stranded. Compensation "paid" is a ledger entry, not a transfer. | whole file | SRC, REPRO |
| V3-07 | **High** | Evidence host check is `startswith`; `https://artifacts.example.evil.test/` passes for `https://artifacts.example`. | L638 | REPRO |
| V3-08 | **High** | Premium may exceed collateral at difficulty > 1.00× (e.g. loss 300, conc 600, 3.00× → 2,550 bps premium vs 2,300 bps collateral). Existing test only checks 1.00×, so ARCHITECTURE's "collateral always exceeds premium" is untested for 1.25–4.00×. | L137–159; `tests/test_pricing.py:186` | NUM, REPRO |
| V3-10 | **High** | Disputes (`indeterminate`) are resolved by one owner key with unbounded power; no timeout, no appeal. | L809–822 | REPRO |
| V3-09 | Medium | No two-party agreement; terms are whatever the obligor submitted; deadline not bound to duration (duration prices, deadline governs). | L494–577 | REPRO |
| V3-11 | Medium | `observed_at` for lateness is a model-written "current UNIX timestamp", not a measured clock; completion time and adjudication time are conflated. | L737, L668 | SRC |
| V3-12 | Medium | `submit_delivery` can overwrite the URL repeatedly until anyone calls `settle`; no content hash, so content can change between submission and judging. | L629–640 | SRC |
| V3-13 | Medium | No pause / emergency control. | — | SRC |
| V3-14 | Medium | `unstake`/`stake` accept `int(str)` with no sign check; negative `unstake` would mint stake if the runtime's `u256` does not reject negatives (unknown). | L475–488 | SRC (theoretical) |
| V3-01 | Medium (tooling) | Line 1 was `# v0.3.0`, so the deploy linter failed and hosted Studio would not read the runtime line. **Fixed on this branch.** | L1 | REPRO |
| V3-15 | Low | `book(cursor, limit)` has no cap on `limit`. | L409 | SRC |
| V3-16 | Low (tooling) | Python test imports failed: stub lacked `genlayer.types/storage` and module-attribute `gl.contract`. **Fixed**, stub extended (`tests/stubs/genlayer/`). | tests | REPRO |
| — | Theoretical | Correlated agent failures understate tail loss (documented in ARCHITECTURE "Known limits"). | `simulator.ts` | SRC |
| — | Theoretical | Same-operator laundering of a clean record with distinct addresses. | — | SRC |

## Preserve

Pricing core and constants, TS/Python vector parity, bps/wei conventions, three narrow consensus sites, the three-verdict space, trusted-host evidence idea, probe ladder, `scripts/check_contract.py`, brand tokens.

## Needs additional tests (planned in V4_TEST_PLAN.md)

Conservation of funds, multi-underwriter share maths, collateral bounds across all 7 difficulty steps, replay/double-settle, pause/resume, dispute timeouts, injection-shaped evidence.
