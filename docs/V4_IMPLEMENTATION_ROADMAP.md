# V4 implementation roadmap

| Milestone | Status | Notes |
| --- | --- | --- |
| M0 Baseline & test repair | done | 10 v3 defects reproduced as assertions |
| M1 Architecture reconciliation | done, decisions PROPOSED | founder sign-off pending |
| M2 Contract v4 (collateral-only) | done on stub runtime | not run on GenVM |
| M3 SDK | done | typed client, fixture transport pinned to contract by parity test; GenLayer transport unverified |
| M4 Design + frontend | done | fixture-backed, fonts fallback in sandbox |
| M5 E2E QA | done within sandbox limits | flow 14 checks, axe 0 violations (7 routes × 2 themes) |
| M6 Pilot docs + review | done (docs) | no external evidence exists yet |

## Next (not started; needs approval or network access)
1. Deploy v4 to a GenLayer test network and run the lifecycle (blocked: no egress here; deployment needs authorisation).
2. Resolve unverified runtime assumptions (see Technical Spec) one by one; fix contract where reality differs.
3. Verify `GenLayerTransport` against the deployment; replace fixture default.
4. Independent security review before any pool-backed work (D2/D3) or real funds.
5. Pilot with one real counterparty pair (see Pilot Plan).
