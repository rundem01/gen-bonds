# V4 Migration Plan

**Governing rule for this phase: nothing in this plan modifies the v3
deployment, the v3 ledger, or the historical record.** v3 is frozen and
read-only until this strategy is reviewed and approved.

---

## 1. What v3 is, precisely

| Item | Value | Status |
|---|---|---|
| Contract | `0x88dbAe3C8D637D0ad53Fe6424c53e72F61566e0c` | live, Studio Next, chain 61997 |
| Settlement evidence | tx `0x86bdd8fac4522de540f1b8a24a751fb40ccbc97b5c804125a31a96d9ed310593` | preserved |
| Committed source | `contracts/GenBonds.py` @ `47e7028` | **does not match the deployment** — fails its own deploy linter (gap analysis §0) |
| Frontend | `gen-bonds-real.vercel.app` | unchanged by this plan |

**Open action (M0.5):** call `version()` on the deployed instance and record the
result below. Until that is done, the deployed semantics are formally unknown
and no claim should be made about what the live contract does.

```
version() @ 0x88dbAe… = ______________    (date: ______, caller: ______)
```

If it returns `"genbonds-flat-storage-v4"`, the deployment corresponds to this
source family with the line-1 defect corrected before deploy. If it returns
anything else, the deployed source must be reconstructed before any statement
about v3 behaviour is published.

---

## 2. Migration strategy: new address, no state transfer

GenLayer contracts are not upgradeable in place. v4 deploys to a new address.
The question is what, if anything, moves with it. The answer is: nothing
on-chain, and here is why for each category.

### 2.1 Ledger balances — **not migrated**

v3 balances are non-redeemable (C2: no `withdraw`, no `emit_transfer`). They are
claims that have never been payable. Importing them into v4 — which *will* be
payable — would mint real liabilities from a ledger that includes any balance
produced by the self-dealing path (C1).

There is no way to distinguish an honest v3 balance from a farmed one by
inspecting the chain, because the exploit uses the contract's intended code
path. Any import would therefore have to trust the attacker.

**Disclosure obligation:** anyone who deposited into v3 must be told plainly
that those funds are not withdrawable from v3 and are not carried into v4,
before v4 launches. This is the one item in this plan that is a commitment to
users rather than an engineering step.

### 2.2 Agent reputation — **not migrated**

Tempting to keep, since reputation is the product. It still cannot come across.
Under C1 an agent could farm its own record in either direction at will:
honoured bonds against a cooperating principal to lower its price, or breaches
against an alt address to extract pool capital. Neither the good nor the bad
records are evidence of anything.

Every agent starts v4 at the beta prior (3 failures in 30 tasks, 1000 bps). The
cost is real: the pricing model is less informative without history, and the
decay ceiling means it takes ~100 settlements to reach the 230 bps floor. The
alternative is pricing v4 risk off manipulable data, which is worse.

### 2.3 Bond records — **archived, not imported**

v3 bonds remain readable at the old address. v4's `book()` starts empty.
A read-only "v3 archive" view in the frontend may link to the old instance; it
must be labelled as a prior contract version, not merged into the v4 ledger.

### 2.4 Evidence and test vectors — **preserved and relabelled**

- `tests/onchain.test.ts` keeps its vectors, retagged as **v3 historical pins**.
  They remain valid: they prove the actuarial core predicted a real settled
  outcome, and that core is unchanged in v4.
- `tests/vectors.json` carries forward unchanged, which M0.3 asserts.
- `README.md` and `SUBMISSION.md` keep the v3 claims, dated and marked as
  referring to the v3 deployment.

---

## 3. Sequence

| Step | Action | Gate |
|---|---|---|
| 1 | Record `version()` of the live instance | M0.5 |
| 2 | Land M0–M1 on `v4/contract-security`; no deployment | M1 acceptance green |
| 3 | Deploy v4 to a **test** address on chain 61997; zero value | M1.8 answered |
| 4 | Run the full lifecycle against the test address with test assets only | M2–M4 acceptance green |
| 5 | Publish the disclosure in §2.1 | before step 6 |
| 6 | Deploy v4 to its production address; frontend switched behind a version check | security review complete |
| 7 | v3 frontend path becomes a read-only archive view | — |

v3 is never written to at any step. There is no step at which v3 and v4 are both
accepting deposits.

---

## 4. Rollback

v4 has no upgrade path either, so "rollback" means: stop pointing the frontend
at the v4 address and disclose. Because no state transfers in, there is nothing
to unwind — which is a direct benefit of §2's no-migration decision and part of
why it was chosen.

The failure mode this protects against is a v4 bug that mirrors C1. If one is
found post-deploy, the pool is drainable and there is no admin pause (by design —
see H3; a pause key is a single key controlling financial outcomes). The
mitigation is therefore *pre*-deployment: M1's adversarial tests and an
independent review, plus a capped pool during the pilot so the maximum loss is
bounded by capital actually at risk. Pilot capital limits are a product decision
and belong in the pilot plan, not here.

---

## 5. Open questions requiring a decision before step 6

Superseded by the consolidated table in `V4_ARCHITECTURE_DECISION_REVIEW.md`
§"Consolidated founder decisions" (F1–F10). The two that gate deployment:

1. **Does `emit_transfer` to an EOA work on chain 61997?** (M1.8 / F10)
   Determines whether v4 settles value or is honestly described as
   pricing-and-adjudication only. Affects both bond tiers — `COLLATERAL_ONLY`
   also needs a working transfer to return collateral.
2. **Pilot pool cap** and the per-counterparty / per-pair exposure caps (F2).
   With `POOL_BACKED` bonds, allowlisting bounds loss but does not prevent
   collusion, so the cap is the real containment — and, under D6, the only
   containment for a bug on the settlement path.

Also unresolved and specific to this plan: **who holds the `evidence_host`
decision per bond.** Spec §3 puts it in the agreed terms; confirm this matches
how a real integrator would operate before the pilot.

### Staged launch enabled by D1

The two tiers have different readiness gates, so they need not launch together:

| Tier | Gates | Governance dependency |
|---|---|---|
| `COLLATERAL_ONLY` | M0–M4, plus M1.8 for collateral return | **none** |
| `POOL_BACKED` | all of the above, plus F1 admission authority, F2 caps, independent review | admission controller must exist |

`COLLATERAL_ONLY` is self-dealing-proof by construction and requires no
allowlist, so it can ship while the admission-authority question (F1) is still
open. Recommended sequencing: launch the collateral-only tier, accumulate real
settlement evidence, then enable pool-backed bonds once F1/F2 are settled and
reviewed.
