# V4 handover

## What exists
Branch `claude/intelligent-ramanujan-a443r7` from baseline `47e7028`. Contract `contracts/GenBondsV4.py`, SDK `src/sdk/`, UI `src/v4/`, tests under `tests/`, docs here. Run `npm test`.

## Founder decisions needed
- **D1** collateral-only pilot (pool risk off).
- **D4** meaning of premium: price of adjudication/record, non-refundable on HONORED/BREACHED, refunded on VOID. Also the **premium level**: collateral-only premium is ~11–15% of face under v3 loads — likely too high for a pilot.
- **D7** collusion: pair-weighting rule proposed, not implemented (changes pricing semantics).
- **D8** indeterminate handling per cause.
- **D9** provisional verdicts + one appeal (no stronger jury yet).
- **D11** two-key delayed resume; who holds the guardian key.
- D2/D3 stay gated until separately approved.

## Blockers
No egress to Studio or docs here: nothing has run on GenVM. `GenLayerTransport` is untested. Deployment and any funds need explicit authorisation.

## Gotchas
Line 1 of each contract must be the runtime declaration (linter enforces). Fixture transport is pinned to the contract by `fixture-parity.test.ts` — change both together. Sandbox screenshots use fallback fonts.

## Resume
`docs/V4_EXECUTION_PROGRESS.md` is the tracker.
