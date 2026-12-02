# Pilot plan (proposal; nothing here has been run)

Goal: one real agreement between two named parties, on a GenLayer **test network with test assets**, to learn whether two-party agreement + evidence + adjudication works in practice.

## Preconditions (all currently unmet)
1. Founder approves D1, D4, D7, D8, D9, D11 and the premium level.
2. v4 deployed to a test network (needs authorisation and network access); runtime assumptions in the Technical Spec checked one by one.
3. Guardian key distinct from owner, held by a different person.
4. Trusted evidence host chosen and set at deploy.

## Scope
Collateral-only, face ≥ test minimum, one obligor, one principal, one task with objectively checkable criteria and a public artifact URL.

## Steps
Propose → both accept identical terms → fund → agent submits evidence + sha256 → request verdict → 24 h appeal window → finalize → withdraw. Record every transaction hash and the adjudicator's output.

## Success measures (to be recorded, not assumed)
Lifecycle completes without manual intervention; validators reach consensus on adjudication; hash check behaves on live `web.render`; both parties can explain the outcome from the UI alone.

## Stop conditions
Any conservation mismatch, consensus failure on adjudication, or transfer not matching ledger → pause, no further bonds.

## Out of scope
Real funds, pool-backed issuance, public launch, marketing claims.
