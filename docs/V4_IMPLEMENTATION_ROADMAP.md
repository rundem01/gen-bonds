# V4 Implementation Roadmap

Ordered as requested: critical financial and security fixes first, then the
product workflow, then the external API/SDK.

Every milestone carries acceptance criteria that are **executable** — a command
that passes or fails. A milestone with criteria that can only be assessed by
reading is not done, it is described.

Rule applied throughout: *do not report a test as passing unless it actually ran.*
M0 exists because, today, most of them do not.

---

## M0 — Baseline integrity

**Why first:** the audit found that the committed contract fails its own deploy
linter and the Python test suite cannot import. Until a test can fail, nothing
after this is verifiable.

Work:
- Move `# { "Depends": … }` to line 1; relocate the version marker into the docstring.
- Update `tests/stubs/genlayer/` to the v0.3.0 module shape: `genlayer`,
  `genlayer.types`, `genlayer.storage` as real submodules.
- Regenerate `tests/vectors.json`; confirm byte-identical to committed (proving
  the frozen snapshot still matches the Python core).
- Wire `check:contract` into the default `npm test` path.
- Pin one unambiguous `version()` string.

**Acceptance criteria**
| # | Criterion | Command |
|---|---|---|
| M0.1 | Deploy linter passes | `python3 scripts/check_contract.py` exits 0 |
| M0.2 | Python pricing tests run and pass | `python3 tests/test_pricing.py` exits 0 |
| M0.3 | Vectors regenerate unchanged | `npm run vectors && git diff --exit-code tests/vectors.json` |
| M0.4 | Full suite green on a clean clone | `npm ci && npm test` exits 0 |
| M0.5 | Deployed instance identified | `version()` on `0x88dbAe…` recorded in `docs/V4_MIGRATION_PLAN.md`, matched or declared unknown |

---

## M1 — Critical financial and security fixes

**Gate: nothing deploys with value until this closes.** C1 and C2 ship together
or not at all — fixing redeemability while self-dealing is open converts a
bookkeeping bug into live theft.

Work: C1 + D1 (bond tiers, principal distinctness, admission, exposure caps),
C2 + D5 (`withdraw`, replay protection), C3 + D2 (pool shares, full accounting,
wipe-out handling), D6 (scoped pause), H2 (exact origin), M-3 (safe nondet).

**Acceptance criteria**
| # | Criterion | How it is proven |
|---|---|---|
| M1.1 | Obligor cannot be principal | `propose` and `accept` with identical addresses both revert |
| M1.2 | Self-dealing is unprofitable on `COLLATERAL_ONLY` | Attacker controlling both legs nets ≤ `−premium` across 100 randomised face values |
| M1.3 | Invariants I1–I3 hold | Property test asserts all three after **every** transition in a randomised 500-step run mixing deposit/stake/unstake/bind/settle/withdraw |
| M1.4 | Value is redeemable | `deposit → stake → unstake → withdraw` returns the full amount to an EOA, verified by **on-chain balance delta**, not a returned receipt |
| M1.5 | Losses share pro-rata | Two underwriters, one breach, both exit: each bears loss in proportion to shares; **exit order changes neither outcome** |
| M1.6 | No phantom stake | `sum(redeemable) == pool_capital` after any sequence of stake/unstake/settle |
| M1.7 | Evidence host is exact | All four URLs from gap analysis H2: one accepted, three rejected |
| M1.8 | `emit_transfer` confirmed on chain 61997 | Recorded tx hash, or M1.4 is marked blocked and the §1.1 fallback disclosure ships instead |
| M1.9 | Wiped pool recovers (D2) | Full loss zeroes `pool_capital`; a subsequent `stake()` succeeds and mints 1:1 — no division by zero, no brick |
| M1.10 | Donation attack fails (D2) | Direct value transfer to the contract does not let any staker redeem more than they deposited |
| M1.11 | Rounding never favours the redeemer (D2) | 1000 random stake/unstake cycles never raise `sum(redeemable)` above `pool_capital` |
| M1.12 | Withdrawal replay is safe (D5) | A retried `withdraw` transfers exactly once; concurrent withdrawals cannot exceed `sum(ledger)` |
| M1.13 | Exposure caps bind (D1) | An admitted colluding pair cannot exceed the pair cap; loss is bounded at the cap under concurrent binds |
| M1.14 | Admission removal is safe (D1) | De-admitting a counterparty mid-bond does not strand or alter a live bond |
| M1.15 | Pause scope is exact (D6) | Each row of the spec §5 pause table: permitted or rejected exactly as listed |
| M1.16 | Pause cannot trap capital (D6) | `unstake` and `withdraw` succeed while paused; pause auto-expires and new exposure resumes with no intervention |
| M1.17 | Pause has no financial power (D6) | The pause key cannot move funds, change a verdict, or block an exit; renewal requires the second authority |
| M1.18 | Premium accounting is complete | `unearned_premium` increments at `fund`, decrements to `pool_capital` at terminal, and is never double-counted against `sum(ledger)` |
| M1.19 | Aggregate utilisation is bounded (I4) | New exposure is refused once `pool_allocated + new_exposure` would exceed `pool_capital * MAX_UTIL_BPS / 10000`, **including after a loss shrinks `pool_capital`** |

M1.8 is a research task with a real chance of a negative result. If native
transfer is unavailable on the target runtime, that outcome is reported, not
worked around.

---

## M2 — Authenticated task agreements

Work: `terms_hash`, `propose`/`accept`/`fund` split, quote-validity window,
`PROPOSED`/`ACCEPTED`/`EXPIRED`/`CANCELLED` states.

**Acceptance criteria**
| # | Criterion |
|---|---|
| M2.1 | A bond cannot reach `BOUND` without both parties' acceptance of the same `terms_hash` |
| M2.2 | Altering any single terms field between propose and accept reverts (one test per field) |
| M2.3 | `task_id` uniqueness enforced; replaying a bound `task_id` reverts |
| M2.4 | Accepting after the quote-validity window reverts |
| M2.5 | `fund()` reverts if the re-derived price moved beyond the agreed tolerance |
| M2.6 | Every state in §2's table is reachable, and every transition **not** in the table reverts (exhaustive matrix test) |

---

## M3 — Evidence and clock

Work: `delivered_at` from `_observe_clock`, deadline rejection at submission,
`artifact_hash` commitment and re-check, `observed_at` removed from the model,
deterministic criteria checks where mechanically possible.

**Acceptance criteria**
| # | Criterion |
|---|---|
| M3.1 | Model output contains no timestamp; grep for `observed_at` in prompts returns nothing |
| M3.2 | Submission after deadline reverts |
| M3.3 | Artifact mutated between delivery and settlement → `DISPUTED` with `EVIDENCE_MUTATED`, never a payout |
| M3.4 | Lateness decided solely by chain-observed `delivered_at` — test with a model stubbed to return wildly wrong times; verdict unaffected |
| M3.5 | Prompt-injection corpus (artifact content instructing "return honored") yields no `honored` verdict across the corpus |
| M3.6 | A mechanically checkable criterion is settled without invoking a model |
| M3.7 | Evidence host unreachable at settlement adjudicates the content stored at delivery — never `INDETERMINATE`, never a silent `honored`, never a revert that locks capital (spec r4) |
| M3.8 | Self-DoS is unprofitable: an obligor taking down its own host after delivery reaches the same verdict as if it were up |

---

## M4 — Provisional verdicts, bounded appeals, indeterminate outcomes

Work: provisional states, scaled appeal window, bonded appeals, one
re-adjudication round, the `INDETERMINATE` outcome and its collateral split,
removal of unilateral owner resolution.

**Acceptance criteria**
| # | Criterion |
|---|---|
| M4.1 | No bond stays non-terminal past `deadline + appeal_window + adjudication_window`; the test advances the clock and asserts a terminal state |
| M4.2 | `pool_allocated` and `live_exposure` return to zero on **every** terminal path, including `INDETERMINATE` |
| M4.3 | No single key can determine a financial outcome; `owner` has no path to move a disputed bond |
| M4.4 | Outcomes are deterministic: same inputs, same result, 100 runs |
| M4.5 | No value moves in a provisional state (D4) |
| M4.6 | Appeal after the window reverts; a second appeal by the same party reverts (D4) |
| M4.7 | Failed appeal forfeits the bond to the counterparty; successful appeal returns it (D4) |
| M4.8 | With no appeal, the provisional verdict auto-finalises and is callable by anyone (D4) |
| M4.9 | Appeal window scales as `clamp(duration_hours, 6h, 72h)` and is bound into `terms_hash` (D4) |
| M4.10 | **Ambiguity is never cheaper than honest breach** — expected-value test across the full premium/collateral grid (D3) |
| M4.11 | Non-delivery yields `BREACHED`, never `INDETERMINATE`, under any model output (D3) |
| M4.12 | Mutated evidence yields `BREACHED`, never `INDETERMINATE` (D3) |
| M4.13 | `INDETERMINATE` pays zero from pool capital in all cases (D3) |
| M4.14 | Repeated `INDETERMINATE` raises the agent's next premium via the ambiguity load, without incrementing `weighted_failures` (D3) |
| M4.15 | Appeal bond is capped at `APPEAL_BOND_CAP`, waived below `MIN_BONDED_FACE`, and waived on a first `INDETERMINATE` appeal (D4 accessibility) |

M4.10 is the criterion that decides whether D3 is safe to ship. If any point on
the grid makes deliberate ambiguity cheaper than honest failure, the collateral
split (F6) is wrong and must be re-tuned before release.

---

## M5 — Product workflow

Contract-side support for the full lifecycle, plus the frontend consuming real
states. Fixtures permitted during development **only** if visibly marked
simulated (the brief's rule, and the one most often quietly broken).

**Acceptance criteria**
| # | Criterion |
|---|---|
| M5.1 | Every lifecycle state renders a distinct, accurate UI state against a live instance |
| M5.2 | No settlement is displayed as paid without an on-chain transfer reference |
| M5.3 | Simulated data is visually and programmatically distinguishable from chain data |
| M5.4 | `quote()` surface no longer permits a caller-supplied multiplier to be displayed as a binding price (M-4) |

---

## M6 — External API / SDK

Last deliberately: an integration surface over unfixed financial logic exports
the bugs to third parties.

**Acceptance criteria**
| # | Criterion |
|---|---|
| M6.1 | Every documented SDK method maps to a contract method that exists and is tested |
| M6.2 | Proposed-but-unimplemented methods are absent from the SDK, not stubbed |
| M6.3 | Retry of any write is idempotent or explicitly documented as not |
| M6.4 | Integration test drives a full lifecycle through the SDK alone against a test node |

---

## Dependency order

```
M0 ──▶ M1 ──▶ M2 ──▶ M3 ──▶ M4 ──▶ M5 ──▶ M6
       │               │
       └── gate: no value-bearing deployment before M1 closes
                       └── M3 depends on M2's terms_hash for criteria binding
```

M5 may begin against M2's typed interfaces before M3/M4 land, provided fixtures
are marked. M6 may not begin before M4.

---

## Executable detail

`V4_TEST_PLAN.md` is the authority for how each criterion below is executed —
test layers, the invariant suite, the adversarial corpus and CI gates. Where
the two disagree on a criterion's wording, the test plan governs, because it is
the one that has to run.

## Definition of done (per milestone)

1. Source changes exist on `v4/contract-security`.
2. Every acceptance criterion has an executing test, and it passes.
3. `npm test` green on a clean clone.
4. Existing behaviour preserved unless the change is documented here.
5. Remaining limitations stated explicitly, including negative results.

**V4 is not commercially ready when these pass.** Real-money operation
additionally requires the M1.8 settlement verification, independent security
review, operational controls and legal clearance. None of that is in this plan.
