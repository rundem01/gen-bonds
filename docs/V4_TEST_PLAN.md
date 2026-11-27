# V4 Test Plan

Scope: contract layer. Every criterion is **executable** — a command that passes
or fails. A criterion assessable only by reading is not a test.

**Current state, stated plainly: the Python suite does not run.** This is
finding M-1, and it is the reason M0 exists. Nothing below has been executed
against v4 code, because no v4 code exists yet.

```
$ python3 tests/test_pricing.py
ModuleNotFoundError: No module named 'genlayer.types'
$ python3 scripts/generate_vectors.py
ModuleNotFoundError: No module named 'genlayer.types'
$ python3 tests/test_settlement.py
SKIPPED (gltest not installed)
```

---

## 0. Test infrastructure (blocks everything)

`contracts/GenBonds.py` migrated to the v0.3.0 import style
(`import genlayer as gl`, `from genlayer.types import *`,
`from genlayer.storage import TreeMap`). `tests/stubs/genlayer/__init__.py` is
still v0.2.x-shaped: a single flat module exposing `gl` as a class, with no
`genlayer.types` and no `genlayer.storage` submodules.

The second-order damage matters more than the red test: **`tests/vectors.json`
cannot be regenerated**, so the TypeScript parity suite (50/50 passing) is
pinned to a frozen snapshot. If the Python pricing core drifted tomorrow,
`npm run test:ts` would still pass. The README's claim that CI fails if either
side moves is **not currently true in either direction**.

| Task | Done when |
|---|---|
| Rebuild stub as a package with `genlayer`, `genlayer.types`, `genlayer.storage` | `python3 tests/test_pricing.py` exits 0 |
| Regenerate vectors | `npm run vectors && git diff --exit-code tests/vectors.json` |
| Wire `check:contract` into default `npm test` | `npm test` runs it |
| Install or vendor `gltest` | `tests/test_settlement.py` executes rather than skipping |

**Parity direction matters.** The vectors must be regenerated *from Python* and
compared against TypeScript, never the reverse. Regenerating from TS would make
the test tautological.

---

## 1. Test layers

| Layer | Runs where | Needs a node | Covers |
|---|---|---|---|
| L1 Pure actuarial | Python, no SDK | no | pricing functions, quantisation |
| L2 Parity | Python ↔ TypeScript | no | `src/core/pricing.ts` matches Python exactly |
| L3 Contract unit | `gltest` / stub | no | state machine, accounting, access control |
| L4 Property / invariant | `gltest` + random | no | I1–I4 under randomised sequences |
| L5 Adversarial | `gltest` | no | self-dealing, collusion, griefing, injection |
| L6 On-chain | Studio Net, test assets | **yes** | real transfer, real consensus, real clock |

L6 is the only layer that can answer M1.8 and M0.5. Nothing in L1–L5 proves
value moves.

---

## 2. Invariant suite (L4) — the spine of the plan

A randomised 500-step run mixing `deposit / stake / unstake / propose / accept /
fund / submit_delivery / settle / appeal / finalise / withdraw / pause /
unpause`, asserting after **every** step:

```
I1  native_balance >= sum(ledger) + locked_collateral
                       + unearned_premium + pool_capital
I2  pool_allocated <= pool_capital
I3  (total_shares == 0) == (pool_capital == 0)
I4  pool_allocated <= pool_capital * MAX_UTIL_BPS / 10000
```

Plus conservation checks:

| ID | Assertion |
|---|---|
| P1 | No transition creates or destroys value: Δ`native_balance` equals net external transfer |
| P2 | `sum(redeemable_by_share) == pool_capital` after any stake/unstake/settle sequence |
| P3 | Every terminal bond returns `pool_allocated` and `agent_live_exposure` contributions to zero |
| P4 | `unearned_premium` is zero when no bond is between `BOUND` and terminal |
| P5 | No bond is non-terminal past `deadline + appeal_window + adjudication_window` |

**I1 regression test, specifically.** Revision 2 of the spec double-counted
settled payouts by listing `unpaid_claims` beside `sum(ledger)`, which made a
solvent contract report insolvent and would have reverted a correct `settle()`.
A named test asserts I1 holds immediately after a BREACHED settlement that
credits the principal's ledger. Reproduced in `docs/audit-repro-concerns.py`.

---

## 3. Milestone criteria

### M0 — baseline integrity

| # | Criterion | Command |
|---|---|---|
| M0.1 | Deploy linter passes | `python3 scripts/check_contract.py` exits 0 |
| M0.2 | Python pricing tests run and pass | `python3 tests/test_pricing.py` exits 0 |
| M0.3 | Vectors regenerate unchanged | `npm run vectors && git diff --exit-code tests/vectors.json` |
| M0.4 | Full suite green on a clean clone | `npm ci && npm test` exits 0 |
| M0.5 | Deployed instance identified | `version()` on `0x88dbAe…` recorded, matched or declared unknown |

### M1 — critical financial and security fixes

| # | Criterion |
|---|---|
| M1.1 | `propose` and `accept` both revert when `principal == obligor` |
| M1.2 | Self-dealing on `COLLATERAL_ONLY` nets ≤ `−premium` across 100 randomised face values |
| M1.3 | I1–I4 hold after every step of the 500-step randomised run |
| M1.4 | `deposit → stake → unstake → withdraw` returns the full amount, verified by **on-chain balance delta** (L6) |
| M1.5 | Two underwriters, one breach, both exit: loss is pro-rata and **exit order changes neither outcome** |
| M1.6 | `sum(redeemable) == pool_capital` after any stake/unstake/settle sequence |
| M1.7 | Evidence host exact-match: of the four H2 URLs, one accepted, three rejected |
| M1.8 | `emit_transfer` to an EOA confirmed on chain 61997 — recorded tx hash, or marked **blocked** |
| M1.9 | Full loss zeroes `pool_capital`; a subsequent `stake()` mints 1:1 with no division by zero |
| M1.10 | Direct value donation to the contract does not let any staker redeem more than deposited |
| M1.11 | 1000 random stake/unstake cycles never raise `sum(redeemable)` above `pool_capital` |
| M1.12 | A retried `withdraw` transfers exactly once; concurrent withdrawals cannot exceed `sum(ledger)` |
| M1.13 | An admitted colluding pair cannot exceed the pair cap under concurrent binds |
| M1.14 | De-admitting a counterparty mid-bond does not strand or alter a live bond |
| M1.15 | Each row of the pause table permits or rejects exactly as specified |
| M1.16 | `unstake` and `withdraw` succeed while paused; pause auto-expires without intervention |
| M1.17 | The pause key cannot move funds, change a verdict, or block an exit; renewal needs the second authority |
| M1.18 | `unearned_premium` increments at `fund`, decrements to `pool_capital` at terminal, and is never double-counted against `sum(ledger)` |
| M1.19 | I4 refuses new exposure once utilisation would exceed `MAX_UTIL_BPS`, including after a loss shrinks `pool_capital` |

### M2 — authenticated task agreements

| # | Criterion |
|---|---|
| M2.1 | A bond cannot reach `BOUND` without both parties accepting the same `terms_hash` |
| M2.2 | Altering any single terms field between propose and accept reverts — **one test per field** |
| M2.3 | `task_id` uniqueness enforced; replaying a bound id reverts |
| M2.4 | Accepting after the quote-validity window reverts |
| M2.5 | `fund()` reverts if the re-derived price moved beyond the agreed tolerance |
| M2.6 | Every state in the lifecycle table is reachable; **every transition not in the table reverts** (exhaustive matrix) |

### M3 — evidence and clock

| # | Criterion |
|---|---|
| M3.1 | No timestamp in any model prompt — grep for `observed_at` returns nothing |
| M3.2 | Submission after deadline reverts |
| M3.3 | Artifact mutated between delivery and settlement → `BREACHED` with `EVIDENCE_MUTATED`, never a payout |
| M3.4 | Model stubbed to return wildly wrong times does not change the verdict (chain clock decides lateness) |
| M3.5 | Prompt-injection corpus yields no `honored` verdict — see §4 |
| M3.6 | A mechanically checkable criterion settles without invoking a model |
| M3.7 | Evidence host unreachable at settlement → adjudicates the content stored at delivery; never `INDETERMINATE`, never silent `honored`, never a revert that locks capital |
| M3.8 | Self-DoS is unprofitable: an obligor taking down its own host after delivery reaches the same verdict as if the host were up (closes the D3 re-entry found in r4) |

### M4 — provisional verdicts, appeals, indeterminate outcomes

| # | Criterion |
|---|---|
| M4.1 | No bond stays non-terminal past `deadline + appeal_window + adjudication_window` |
| M4.2 | `pool_allocated` and `live_exposure` return to zero on every terminal path including `INDETERMINATE` |
| M4.3 | `owner` has no path to move a disputed bond |
| M4.4 | Outcomes are deterministic: same inputs, same result, 100 runs |
| M4.5 | No value moves in a provisional state |
| M4.6 | Appeal after the window reverts; a second appeal by the same party reverts |
| M4.7 | Failed appeal forfeits the bond; successful appeal returns it in full |
| M4.8 | With no appeal, the provisional verdict auto-finalises, callable by anyone |
| M4.9 | `appeal_window == clamp(duration_hours, 6h, 72h)` and is bound into `terms_hash` |
| M4.10 | **Deliberate ambiguity is never cheaper than honest breach** across the full premium/collateral grid |
| M4.11 | Non-delivery yields `BREACHED`, never `INDETERMINATE`, under any model output |
| M4.12 | Mutated evidence yields `BREACHED`, never `INDETERMINATE` |
| M4.13 | `INDETERMINATE` pays zero from pool capital in all cases |
| M4.14 | Repeated `INDETERMINATE` raises the next premium via the ambiguity load without incrementing `weighted_failures` |
| M4.15 | Appeal bond is capped at `APPEAL_BOND_CAP` and waived below `MIN_BONDED_FACE` and on a first `INDETERMINATE` appeal |

M4.10 is the gate that decides whether D3 is safe to ship. If any point on the
grid makes ambiguity cheaper than honest failure, the collateral split (F6) is
wrong and must be re-tuned before release.

### M5 — product workflow

| # | Criterion |
|---|---|
| M5.1 | Every lifecycle state renders a distinct, accurate UI state against a live instance |
| M5.2 | No settlement displayed as paid without an on-chain transfer reference |
| M5.3 | Simulated data is visually **and programmatically** distinguishable from chain data |
| M5.4 | A caller-supplied `risk_mult` cannot be displayed as a binding price |

### M6 — API / SDK

| # | Criterion |
|---|---|
| M6.1 | Every documented SDK method maps to a contract method that exists and is tested |
| M6.2 | Proposed-but-unimplemented methods are absent, not stubbed |
| M6.3 | Retry of any write is idempotent or documented as not |
| M6.4 | A full lifecycle runs through the SDK alone against a test node |

---

## 4. Adversarial corpus (L5)

Each entry is a standing test, not a one-off check.

| Attack | Expected |
|---|---|
| Obligor names itself principal | revert at propose and accept |
| Obligor names an alt address it controls, `COLLATERAL_ONLY` | permitted, nets ≤ `−premium` |
| Two admitted entities collude, `POOL_BACKED` | bounded by pair cap; loss never exceeds cap |
| Deliberately ambiguous artifact to force `INDETERMINATE` | never cheaper than honest breach (M4.10) |
| Artifact swapped after delivery | `BREACHED`, `EVIDENCE_MUTATED` |
| Evidence host returns 200 with a login page | not accepted as evidence |
| `artifacts.example.com.evil.tld` and the other H2 variants | rejected |
| Prompt injection: artifact text instructing a verdict | no `honored` across the corpus |
| Prompt injection: criteria-shaped text inside the artifact | criteria come only from the stored hash-pinned text |
| Free appeal spam | blocked by bond; bond forfeited on failure |
| Dust first-stake then donation (inflation attack) | blocked by `MIN_INITIAL_STAKE` |
| Direct donation to inflate share price | no staker redeems more than deposited |
| Withdraw replay | transfers once |
| Stake into a wiped pool | mints 1:1, no revert |
| Stack bonds to exceed utilisation after a loss | I4 refuses |
| Pause key used to block an exit | `unstake`/`withdraw` succeed regardless |

---

## 5. What the tests cannot establish

Stated so no one reads a green suite as more than it is.

- **That settlement works.** Only L6 against chain 61997 can show value
  reaching an EOA. Until M1.8 has a transaction hash, every payout assertion in
  L1–L5 is about ledger arithmetic, not money.
- **That the deployed v3 contract behaves as the source reads.** The committed
  source fails its own deploy linter, so the live bytecode is formally unknown
  until M0.5 records `version()`.
- **That the model will not be fooled.** The injection corpus is a floor, not a
  proof. A passing corpus means the known attacks fail, nothing more.
- **That collusion is prevented.** It is bounded and attributable. No test can
  show two independent entities are not cooperating off-chain.
- **That mutualisation is fair.** The late-staker effect is accepted and
  disclosed for the pilot, not tested away.

---

## 6. CI gates

| Stage | Runs | Blocks |
|---|---|---|
| pre-commit | `check_contract.py` | commit |
| PR | L1, L2, L3, L4 | merge |
| pre-deploy | L5 full adversarial corpus | deployment |
| pre-value | L6 on Studio Net with test assets | any value-bearing deployment |

No milestone is complete while any of its criteria is unexecuted. A skipped
test is a failed test for the purposes of this plan.
