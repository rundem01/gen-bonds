# GenBonds V4 — Technical Handover

**From:** research and audit phase (Claude chat, 2026-11-20 → 2026-11-27)
**To:** repository-level implementation (Claude Code)
**Branch:** `v4/contract-security`, four commits on top of `47e7028`
**Spec revision:** 4 (accounting corrections in r3, evidence availability in r4)
**Status:** design and audit complete. **No v4 code written. Nothing deployed.**

This document is written to be read without access to the conversation that
produced it. Everything load-bearing is restated here or cited to a file in
`docs/`.

---

## 0. Read this first

Four statements that constrain everything below.

1. **No v4 contract code exists.** Every fix in this package is *specified*,
   not implemented. `contracts/GenBonds.py` is untouched v3.
2. **The Python test suite does not run.** It cannot import. No settlement path
   in this repo has ever been exercised by an executed test.
3. **Whatever is deployed at `0x88dbAe…` is not the committed source.** The
   committed file fails the repo's own deploy linter, so the live bytecode is
   formally unknown.
4. **Nobody has proven value can leave the contract.** v3 has no withdrawal
   path at all, and whether `emit_transfer` works on the target runtime is
   untested.

---

## 0a. The twelve concerns — traceability

Each raised concern, where it is resolved, and the criterion that proves it.
A concern is **not** closed by its specification; it closes when its test passes.

| # | Concern | Resolution | Spec | Criterion |
|---|---|---|---|---|
| 1 | Earned / unearned / refundable premium | `unearned_premium` is a tracked liability from `fund` to terminal; v3 tracked it nowhere, so no refund path could exist | §1.1a | M1.18 |
| 2 | Double-counting unpaid claims vs withdrawable | **Defect in revision 2, corrected.** Listing `unpaid_claims` beside `sum(ledger)` demanded 23 ETH of backing for a 13 ETH obligation — a solvent contract reported insolvent and `settle()` would revert. Now a reporting view over `sum(ledger)`, not a line item | §1.1a, I1 | M1.3, M1.18 |
| 3 | Pool insolvency, zero-capital recovery, epochs | I3 + wipe-out handling fixes the division-by-zero brick. Full per-bond epoch accounting is **deliberately deferred**; mutualisation is disclosed, not solved (F11) | §1.2 | M1.9, M1.10 |
| 4 | Dynamic exposure across repeated lifecycles | **Invariant I4.** Static per-bond caps do not bound the book: after a 40 ETH loss, 42 ETH live against 60 ETH capital is 70% utilisation nothing notices | §1.3, I4 | M1.19 |
| 5 | Collusion and self-dealing | Two tiers. `COLLATERAL_ONLY` is unprofitable to attack by construction; `POOL_BACKED` is allowlisted and capped. Allowlisting bounds loss, it does **not** prevent collusion | §1.3, D1 | M1.2, M1.13 |
| 6 | Indeterminate verdicts | Split by cause. Non-delivery and mutation stay `BREACHED`; genuine ambiguity splits collateral 50/50 with **no pool payout** | §5, D3 | M4.10–M4.14 |
| 7 | Appeal duration, accessibility, capital efficiency | Window scales `clamp(duration, 6h, 72h)` — a flat 72h costs ~75% of throughput on a 24h task. Bond is capped, floored and waived on a first `INDETERMINATE` appeal, so it is a right rather than a paywall | §2, §5, D4 | M4.6–M4.9, M4.15 |
| 8 | Pause expiry and safe resumption | Expiry is not resumption. `PROPOSED` bonds expire on pause; `ACCEPTED` bonds whose deadline lapsed resolve `EXPIRED` without penalty; `MAX_UTIL_BPS` is reduced for a cooldown after unpause | §5, D6 | M1.15–M1.17 |
| 9 | Evidence integrity, availability, injection | Integrity by hash commitment; injection by closed schema and ordering. **Availability was an open hole, closed in r4** — the content stored at delivery is the evidence of record, because every fetch-failure rule is gameable and the `INDETERMINATE` one reopens D3's free option | §4 | M3.3, M3.5, M3.7 |
| 10 | Settlement and withdrawal verification | Unresolved by design. Requires an on-chain balance delta on the target runtime, not a returned receipt | §1.1 | **M1.8**, M1.4, M1.12 |
| 11 | Broken Python test infrastructure | Stub is v0.2.x-shaped; contract is v0.3.0. Blocks everything, including vector regeneration | — | **M0.2**, M0.3 |
| 12 | Deployed identity and runtime capability | `version()` has not been called on the live instance; committed source fails its own linter | — | **M0.5**, M1.8 |

Bold criteria are blockers: **M0.2** and **M0.5** gate all work, **M1.8** gates
any value-bearing deployment.

---

## 1. Project in one paragraph

GenBonds underwrites performance bonds for autonomous agents. An obligor posts
collateral against failing a task; an underwriting pool covers the remainder of
the face value; an LLM adjudicates delivery against agreed criteria through
GenLayer's consensus; the chain settles. The product thesis — *the market
prices reliability instead of asserting it* — is sound and is preserved
unchanged. The v3 implementation of it has three critical financial flaws.

**Repo:** `github.com/rundem01/gen-bonds` · **Frontend:** `gen-bonds-real.vercel.app`
**Deployment:** `0x88dbAe3C8D637D0ad53Fe6424c53e72F61566e0c`, Studio Next, chain 61997
**Stack:** Python GenLayer contract (SDK v0.3.0 style), Vite + TypeScript frontend

---

## 2. Confirmed source-level findings

Established by reading the source. File and line references are to
`contracts/GenBonds.py` @ `47e7028`.

| ID | Finding | Evidence |
|---|---|---|
| C2 | **No value can leave the contract.** `deposit()` (line 456) is payable; there is no `withdraw`, no `emit_transfer` anywhere in the file. `"paid_to_principal"` (line 802) is a number in a TreeMap. | `grep -n "emit_transfer\|withdraw" contracts/GenBonds.py` returns only the deposit decorator |
| H1 | **Settlement deadlines are enforced against an LLM-invented timestamp.** `_adjudicate` asks the model for `"observed_at"` (line 737); `settle()` compares it to the deadline (line 668). `_observe_clock()` (line 679) exists and reads a real clock, but is used only on the no-delivery path. `submit_delivery` (line 629) performs no deadline check at all. | source |
| H3 | **`DISPUTED` is an unbounded owner-gated trap.** Only `resolve_dispute` (line 810) exits it; owner-only, no deadline, no appeal. Capital stays allocated indefinitely. | source |
| H4 | **The committed contract fails its own deploy linter.** `# v0.3.0` occupies line 1 and displaces the required `Depends` declaration. | `python3 scripts/check_contract.py` → non-zero |
| M-1 | **Python tests cannot import.** Contract uses v0.3.0 module layout; `tests/stubs/genlayer/` is v0.2.x-shaped. Consequence: `tests/vectors.json` cannot be regenerated, so the passing TS parity suite is pinned to a frozen snapshot. | `python3 tests/test_pricing.py` → `ModuleNotFoundError` |
| M-2 | **Zero executed settlement coverage.** `tests/test_settlement.py` skips on `importorskip("gltest")`. | execution |
| M-3 | `gl.vm.run_nondet` is the **unsafe** variant in SDK v0.3.0; the sandboxed form is `run_nondet_default`. `_observe_clock`'s validator parses leader JSON unguarded. | source + SDK semantics |
| M-4 | `quote()` (line 350) accepts a caller-supplied `risk_mult`; `bind()` re-derives it and may differ. | source |
| M-5 | Quantisation (nearest 25) and the equivalence band (±25) disagree, so two accepted values can quantise to different steps. Price is leader-decided, not consensus-decided. | source |
| M-6 | `CANCELLED` (line 104) is defined and unreachable. | source |
| M-7 | `premiums_earned` (line 784) increments on breach as well as honour. | source |
| L-1 | Three version labels disagree: header `v0.3.0`, `version()` `"genbonds-flat-storage-v4"`, project "v3". | source |
| L-2 | `book()` advances `next_cursor` by items returned while scanning by bond id; diverges on any gap. | source |
| L-3 | No reentrancy surface today — `_resolve` makes no external call. **Recorded as a property to preserve**, since M1 adds real transfers. | source |

---

## 3. Numerically reproduced findings

Each reproduced by a script in `docs/`. Run them; do not take the numbers on
trust.

```bash
python3 docs/audit-repro-exploits.py    # C1, H2
python3 docs/audit-repro-pool.py        # C3
python3 docs/audit-repro-decisions.py   # D1–D6 review
python3 docs/audit-repro-concerns.py    # the twelve concerns
```

| ID | Finding | Measured |
|---|---|---|
| **C1** | **Self-dealing drains the pool.** `bind()` lets the obligor name the `principal` (line 551), with no distinctness check and no acceptance. On breach, `_resolve` credits the principal the full face value (line 774) while seizing only collateral. | 10 ETH bond: attacker pays 3.000 collateral + 1.286 premium, receives 10.000. **Net +5.714 ETH (+57.1%)**, repeatable |
| **C3** | **Underwriter stake has no share accounting.** `_resolve` reduces `pool_capital` (line 783) but never `underwriter_stake`. | A and B stake 60 each; one 20 ETH loss. A exits with 60 in full; B eats the entire 20. Phantom stake of 20 remains against 0 real capital |
| **H2** | **`trusted_evidence_host` is a prefix match** (line 638). | `artifacts.example.com.evil.tld`, `…@evil.tld` and `…commercial-hijack.io` all accepted |
| D1-a | **`COLLATERAL_ONLY` bonds are self-dealing-proof by construction.** | Attacker nets exactly `−premium` at 1, 10 and 100 ETH face. No admission control required |
| D1-b | **Allowlisting does not make collusion unprofitable.** | Two distinct, separately-admitted entities extract **+11.148 ETH** per 20 ETH cycle |
| D2-a | **Division by zero in the spec's own share math.** A full loss leaves `total_shares > 0`, `pool_capital == 0`; every later `stake()` reverts and the pool is permanently bricked | `ZeroDivisionError`, reproduced |
| D2-b | **I1 double-counted settled payouts** (spec revision 2). Counting `unpaid_claims` beside `sum(ledger)` demanded 23 ETH of backing for a 13 ETH obligation | solvent contract reported insolvent |
| D3 | **Full collateral return on `INDETERMINATE` is a free option.** | Honest breach costs 4.286 ETH; deliberate ambiguity costs 1.286. **70% of downside avoided** |
| D4 | **A flat 72h appeal window destroys capital efficiency.** | 24h task: 365 → 91 turns/year, **75% utilisation loss**. Both parties appealing: 90% |
| C-1 | **Unearned premium is untracked.** Debited from the obligor at line 547, credited to `premiums_earned` only at line 784. In between it sits in `native_balance` and in no liability line | no refund path can exist |
| C-4 | **Static caps do not bound aggregate utilisation.** Bonds priced when the pool was healthy are never repriced | after a 40 ETH loss: 42 ETH live against 60 ETH capital = **70% utilisation**, unnoticed |
| C-3b | **Mutualisation gap.** Shares socialise losses across holders at settlement; exposure is underwritten at fund time | a staker arriving after bind bears 50% of a loss it did not underwrite |

---

## 4. Proposed architectural fixes

Specified in `V4_TECHNICAL_SPEC.md`. **None implemented.**

| Area | Fix |
|---|---|
| Self-dealing | `principal != obligor` at propose and accept; two bond tiers (`COLLATERAL_ONLY` open, `POOL_BACKED` allowlisted + capped); payout from accounted sources only |
| Redeemability | `withdraw` with debit-before-transfer replay protection; invariants I1–I4 |
| Accounting | Four mutually exclusive liability lines; `unearned_premium` tracked from fund to terminal; `unpaid_claims` is a reporting view, not a line; `reserves` dropped as a double-count |
| Underwriter losses | Pool shares; losses and premiums accrue to share value; I3 wipe-out handling; `MIN_INITIAL_STAKE` against inflation attacks |
| Exposure | Per-counterparty and per-pair caps, **plus** I4 aggregate utilisation check at fund time |
| Clock | `delivered_at` stamped by `_observe_clock()`; deadline rejected at submission; `observed_at` removed from the model entirely |
| Evidence | Exact origin match; `artifact_hash` committed at delivery and re-checked at settlement; deterministic criteria checked in Python before any model is invoked |
| Verdicts | Provisional states; nothing moves until finalisation; bonded, capped, waivable appeals; `appeal_window = clamp(duration, 6h, 72h)` |
| Indeterminate | Split by cause — non-delivery and mutated evidence stay `BREACHED`; genuine ambiguity splits collateral 50/50 with **no pool payout** |
| Emergency | Pause gates only new exposure; `unstake`/`withdraw` never pausable; auto-expiry; split pause/unpause authority; gradual resumption via reduced `MAX_UTIL_BPS` |

---

## 5. Explicitly approved decisions

Approved by the founder on 2026-11-23 as D1–D6, **as amended** by
`V4_ARCHITECTURE_DECISION_REVIEW.md`. Where the review differs from the
decision as originally worded, the amended form is what is specified.

| | Decision | Status |
|---|---|---|
| D1 | Two-party agreement, admission control, exposure limits, collateral-only tier | approved, **amended**: open admission for `COLLATERAL_ONLY`; allowlist described as attribution + rate-limiting, not collusion prevention |
| D2 | Complete asset/liability accounting | approved, **amended**: `reserves` dropped; `unpaid_claims` demoted to a view; `unearned_premium` added |
| D3 | Separate `INDETERMINATE` outcome, no automatic pool payout | approved, **amended**: collateral splits 50/50 rather than returning in full |
| D4 | Provisional verdicts, both parties may appeal | approved, **amended**: window scales `clamp(6h, 72h)`; appeals bonded, capped and waivable |
| D5 | Prove real transfer before enabling guarantees | approved unreserved |
| D6 | Narrow pause, no unrestricted admin control | approved, **amended**: exact scope table; auto-expiry; gradual resumption |

---

## 6. Decisions requiring founder approval

Blocking implementation. Recommendations given; none is settled.

| # | Decision | Recommendation | Blocks |
|---|---|---|---|
| F1 | Who controls `POOL_BACKED` admission | Not a single `owner` key — note this conflicts with D6's prohibition on privileged financial roles | M1 |
| F2 | Exposure caps: per-counterparty, per-pair, `MAX_UTIL_BPS` | 10% / 15% / 60% | M1 |
| F3 | Ship the open `COLLATERAL_ONLY` tier first | Yes — provably safe, no governance dependency | M1 |
| F4 | `MIN_INITIAL_STAKE` | Non-zero inflation-attack floor | M1 |
| F5 | Wiped pool auto-resets | Yes | M1 |
| F6 | `INDETERMINATE` collateral split | 50/50 obligor/principal | M4 |
| F7 | Appeal window: flat 72h or scaled | Scaled, `clamp(duration, 6h, 72h)` | M4 |
| F8 | `appeal_bond_bps`, `APPEAL_BOND_CAP`, `MIN_BONDED_FACE` | 10%, a cap, a floor | M4 |
| F9 | Pause authority split and `PAUSE_MAX_DURATION` | Separate pause/unpause roles; 14 days | M1 |
| F10 | Fallback positioning if M1.8 is negative | Ship as a pricing/adjudication instrument, stated plainly | M1 |
| F11 | Mutualisation: accept and disclose, or add share lock-up | Accept + disclose for the pilot | M5 |
| F12 | Pilot pool cap — the only containment for a settlement-path bug | A hard number before any value-bearing deployment | deploy |

**F1, F3 and F7 differ materially from the decisions as written.** They need
explicit confirmation rather than assumed assent.

---

## 7. Unverified runtime assumptions

Everything here is an assumption, not a fact. Each needs a test on the real
runtime before anything depends on it.

| # | Assumption | How to settle it | If false |
|---|---|---|---|
| U1 | `emit_transfer` to an EOA works on chain 61997 | L6 test, record the tx hash (M1.8) | v4 cannot pay out at all — **both tiers**, since collateral return also needs it. Ship as pricing/adjudication only (F10) |
| U2 | The deployment at `0x88dbAe…` corresponds to this source family | Call `version()` (M0.5) | No claim about v3 behaviour can be published until the source is reconstructed |
| U3 | `run_nondet_default` is the sandboxed variant in the pinned runtime | Read the installed SDK's type stubs | Validator error handling is silently absent |
| U4 | The SDK exposes a usable chain clock via `_observe_clock`'s pattern | It is already used on the no-delivery path in v3, so probably sound — confirm under v0.3.0 | H1's fix needs a different mechanism |
| U5 | `gltest` is installable in CI | Attempt it in M0 | L3–L5 need a different harness |
| U6 | Native balance is readable from inside the contract for I1 | Check the SDK surface | I1 becomes unassertable on-chain and must move to an off-chain reconciliation read |

U1 and U6 are the two that can invalidate the architecture rather than just
delay it.

---

## 8. Outstanding security risks

Open after all specified fixes land.

| Risk | Residual after v4 | Containment |
|---|---|---|
| Collusion between genuinely independent admitted entities | **Not eliminated.** Bounded and attributable only | Per-pair cap (F2), legal recourse via admission records |
| Bug on the settlement path | Pause cannot stop it by design — pausing settlement would be expropriation | Pilot pool cap (F12), independent review |
| Prompt injection | Corpus is a floor, not a proof | Deterministic checks first; closed verdict schema; truncated artifact; criteria injected before content |
| Evidence host availability | A host that disappears yields `INDETERMINATE`, which costs the obligor half its collateral through no fault | Accepted; disclosed; F6 ratio is the lever |
| Model disagreement on borderline criteria | Produces `INDETERMINATE`, not a wrong payout | Acceptable by design |
| Mutualisation timing | A staker can enter after a risky bond binds, or exit before it settles | Accepted and disclosed (F11) |
| Admission-authority capture | Whoever controls admission controls pool access | **Unresolved — F1** |
| Price staleness after resumption | Quotes agreed pre-pause | `PROPOSED` expires on pause; `fund()` re-derives |

---

## 9. Immediate implementation priorities

Strict order. Each gate is a hard stop.

**M0 — baseline integrity.** Nothing downstream is verifiable until a test can
fail. Fix the line-1 `Depends` defect, rebuild the test stub for the v0.3.0
module layout, regenerate `vectors.json` and prove it byte-identical, wire
`check:contract` into `npm test`, record `version()` from the live instance.

**M1 — critical fixes, behind one gate.** C1 and C2 ship together or not at
all: making value redeemable while self-dealing is open converts a bookkeeping
bug into live theft. Plus C3, D1 tiers, D2 accounting, D6 pause, H2, M-3.
**No value-bearing deployment before M1 closes.**

**M2 — authenticated agreements.** `terms_hash`, propose/accept/fund split.

**M3 — evidence and clock.** Chain keeps time; model judges content only.

**M4 — provisional verdicts, bounded appeals, `INDETERMINATE`.**

Then M5 (product workflow) and M6 (SDK). Full criteria in
`V4_IMPLEMENTATION_ROADMAP.md` and `V4_TEST_PLAN.md`.

---

## 10. Work that can proceed concurrently

Genuinely unblocked by the financial review:

| Workstream | Depends on | Why it can start |
|---|---|---|
| Design system, visual direction | nothing | No contract dependency. Brand colours must be extracted from existing CSS and preserved |
| Frontend implementation | M2's lifecycle states and typed interfaces (specified, not built) | Build against the state table in `V4_TECHNICAL_SPEC.md` §2 with **clearly marked** fixtures |
| SDK interface design | M2 terms model | Design the surface; do not publish methods that do not exist (M6.2) |
| Test harness construction | M0 | The harness itself is M0 work and is the critical path |
| Product and pilot planning | F12 | Pilot cap and target customer can be worked in parallel |
| Documentation | this package | — |

Two rules for concurrent work, from the original brief and worth restating:
fixtures must remain visibly marked as simulated, and no interface may
represent a capability that is not implemented.

**Blocked:** anything that moves value, any deployment, any public claim that
settlement works.

---

## 11. Financial deployment blockers

A deployment that can hold value requires **all** of the following. None is
currently satisfied.

| # | Blocker | State |
|---|---|---|
| B1 | M1.8: `emit_transfer` proven on chain 61997 with a recorded tx hash | **open** (U1) |
| B2 | M1 acceptance criteria all green, including the I1–I4 property run | **open** — no code |
| B3 | Adversarial corpus (test plan §4) passing in full | **open** |
| B4 | F1 admission authority decided, and reconciled with D6 | **open** |
| B5 | F2 exposure caps and F12 pilot pool cap set to hard numbers | **open** |
| B6 | M0.5: deployed v3 instance identified via `version()` | **open** |
| B7 | Independent security review of the financial path | **not started** |
| B8 | Disclosure published: v3 ledger balances are non-redeemable and do not carry into v4 | **open** — a commitment to users, not an engineering step |
| B9 | Legal clearance for real-money operation | **out of scope of this package** |

---

## 12. Migration position

No in-place upgrade; GenLayer contracts are not upgradeable. v4 deploys to a
**new address** and `0x88dbAe…` is left read-only.

**Nothing transfers.** Not ledger balances — they are non-redeemable and
indistinguishable from any farmed by C1. Not reputation — manipulable in either
direction under C1, so every agent restarts at the beta prior. The cost is real
(the pricing model is less informative without history, and ~100 settlements
are needed to reach the 230 bps floor) and it is the correct trade.

Preserved and relabelled: `tests/onchain.test.ts` vectors as **v3 historical
pins** — they remain valid evidence that the actuarial core predicted a real
settled outcome, and that core is unchanged in v4.

Full detail in `V4_MIGRATION_PLAN.md`, including the staged launch that D1
enables: `COLLATERAL_ONLY` can ship while F1 is still open.

---

## 13. Document map

| File | Contents |
|---|---|
| `V4_HANDOVER.md` | this document |
| `V3_V4_GAP_ANALYSIS.md` | the audit: 3 Critical, 4 High, 7 Medium, 3 Low, with evidence |
| `V4_TECHNICAL_SPEC.md` | the v4 architecture, revision 3 |
| `V4_ARCHITECTURE_DECISION_REVIEW.md` | D1–D6 critically reviewed; F1–F10 |
| `V4_MIGRATION_PLAN.md` | v3 handling, staged launch, rollback |
| `V4_IMPLEMENTATION_ROADMAP.md` | M0–M6 with acceptance criteria |
| `V4_TEST_PLAN.md` | test layers, invariants, adversarial corpus, CI gates |
| `audit-repro-exploits.py` | C1, H2 |
| `audit-repro-pool.py` | C3 |
| `audit-repro-decisions.py` | D1–D6 analysis |
| `audit-repro-concerns.py` | the twelve concerns |

**Revision note.** `V4_TECHNICAL_SPEC.md` is at revision 3. Revision 1's share
math had a division-by-zero; revision 2's I1 double-counted settled payouts.
Both are fixed in revision 3 and recorded here so a reader does not resurrect a
superseded form. Where any other document disagrees with revision 3, revision 3
governs.

---

## 14. Known repository constraint

The two commits on `v4/contract-security` **could not be pushed** from the
research session:

```
remote: Claude doesn't have GitHub access to rundem01/gen-bonds for your organization
fatal: ... 403
```

Resolve by installing the Claude GitHub App
(`github.com/apps/claude/installations/select_target`) or reconnecting GitHub
in claude.ai connector settings. Until then the work travels as
`v4-audit-and-decisions.patch`, applied with
`git am v4-audit-and-decisions.patch` onto a fresh `v4/contract-security`
branch off `47e7028`.

---

## 15. First actions for the implementing session

1. Verify the branch state: `git log --oneline -3` on `v4/contract-security`
   should show the two audit commits atop `47e7028`.
2. Run all four repro scripts. If any number differs from §3, **stop** — the
   baseline has moved and the audit needs revisiting.
3. Start M0. It is short, mechanical, and nothing else is verifiable until the
   test suite can fail.
4. Before writing any M1 code, get F1–F5 and F9 answered. They change the
   contract's shape, not just its constants.
5. Treat U1 as the highest-value open question. A negative answer changes what
   the product is, and finding out costs one afternoon.
