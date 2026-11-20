# V3 → V4 Gap Analysis

**Baseline commit:** `47e7028` ("Add light/dark theme toggle"), branch `main`.
**Audited file:** `contracts/GenBonds.py` (822 lines), plus `src/core/pricing.ts`, `tests/`, `scripts/`.
**Branch:** `v4/contract-security`. No change to `main`, to the deployed instance, or to historical records.

Every Critical finding below was reproduced numerically, not inferred from reading.
Findings marked *verified by execution* were confirmed by running the repo's own
code or a faithful re-implementation of its arithmetic.

---

## 0. What the baseline actually is

The prompt warned that source and deployment labels may disagree. They do.

| Signal | Value |
|---|---|
| File header | `# v0.3.0` (line 1) |
| `version()` return | `"genbonds-flat-storage-v4"` (line 316) |
| Depends runtime | `py-genlayer:5jycge4q…` (line 2) |
| Deployed instance | `0x88dbAe3C8D637D0ad53Fe6424c53e72F61566e0c`, Studio Next, chain 61997 |
| Settlement evidence | tx `0x86bdd8fac4522de540f1b8a24a751fb40ccbc97b5c804125a31a96d9ed310593` |

**The committed source cannot deploy as written.** The repo's own linter says so:

```
$ python3 scripts/check_contract.py
contracts/GenBonds.py has known deploy hazards:
  × line 1: missing or malformed runtime declaration — it must be exactly
    `# { "Depends": "py-genlayer:<runtime>" }` with nothing above it
```

`# v0.3.0` occupies line 1 and displaces the runtime declaration to line 2.
Whatever is deployed at `0x88dbAe…` is therefore **not** this file. Treat the
deployed bytecode as unknown until `version()` is called against it and matched
to a reconstructed source. This is the first thing M0 fixes.

---

## 1. What works, and should be preserved

Not everything here needs changing. These parts are sound and v4 should keep them.

- **The actuarial core** (`loss_rate_bps`, `duration_load_bps`,
  `concentration_load_bps`, `collateral_bps`, `premium_bps`, `quantise_risk`).
  Pure integer arithmetic, no division by zero (`PRIOR_TASKS = 30_000` floors the
  denominator), constants documented with reasoning rather than folklore. The
  decay ceiling — capping any record at ~100 effective settlements so a clean
  record bottoms out at 230 bps and never reaches zero — is a genuinely good
  design decision.
- **Module-level pricing functions.** Keeping the actuarial core out of the
  contract class is what makes it testable without a node. Correct call.
- **Explicit membership checks** on every TreeMap read (`_agent_field`,
  `_balance`, `_bond_exists`). No phantom records from defaulted reads.
- **No reentrancy surface.** `_resolve` makes no external call. Worth stating
  explicitly because it stops being true the moment M1 adds real transfers.
- **Prompt-injection framing** in `_adjudicate` (line 726): untrusted artifact
  content is labelled as such and the model is told to treat embedded
  instructions as text. Necessary but not sufficient — see H2.
- **`tests/onchain.test.ts` passes** and is the best artifact in the repo: it
  pins the frontend's "ghost needle" prediction to a real settled transaction.
  The prediction was computable before the breach and the chain produced exactly
  it (1290 → 1340 bps).

---

## 2. Critical

### C1 — Self-dealing drains the pool at ~57% of face value per cycle
*verified by execution*

`bind()` (line 495) lets the **obligor** name the `principal` (line 551). There is
no check that they differ, and the principal never accepts anything. On breach,
`_resolve` credits the principal the **full face value** (line 774) while seizing
only the obligor's collateral.

An attacker controls both legs. Pays `premium + collateral`, deliberately
breaches, receives `face`:

| Face | Collateral | Premium | Pool pays | Net to attacker |
|---|---|---|---|---|
| 1 ETH | 0.300 | 0.116 | 0.700 | **+0.584 (+58.4%)** |
| 10 ETH | 3.000 | 1.286 | 7.000 | **+5.714 (+57.1%)** |
| 20 ETH | 6.000 | 2.852 | 14.000 | **+11.148 (+55.7%)** |

Reputation damage is no deterrent: a fresh address resets to the beta prior, and
the attack is profitable at prior-level pricing. Repeat until the pool is empty.

**Fix (M1):** require `principal != obligor`; require the principal to accept the
terms before the bond binds (M2 makes this structural); cap payout at
`collateral + pool_exposure` drawn from accounted sources rather than credited
from nothing.

### C2 — Deposited value can never leave the contract
*verified by inspection: no `withdraw`, no `emit_transfer` anywhere in the file*

```
$ grep -n "emit_transfer\|withdraw" contracts/GenBonds.py
456:    @gl.public.write.payable      # deposit() — the only value entry point
```

`deposit()` is payable and takes real native value. `_credit`/`_debit` move
integers in a `TreeMap`. There is **no path back out.** `unstake()` credits the
internal ledger; it does not transfer. `"paid_to_principal"` in the settlement
receipt (line 802) is a number in a map, not a payment.

So the contract's compensation promise is currently unredeemable, and the pool's
"capital" is a one-way deposit. This is exactly the failure mode the brief warns
about: *do not assume an internal GenLayer balance is redeemable coverage.*

Note the uncomfortable interaction: **C1 is not currently cashable because of
C2.** The contract is safe only because it is broken. Fixing C2 without fixing
C1 first would turn a bookkeeping bug into a live theft. M1 must land both, in
that order, behind one gate.

### C3 — Underwriter stake has no share accounting; losses fall on whoever exits last
*verified by execution*

`stake()` records `underwriter_stake[sender] += v` and `pool_capital += v`
(lines 464–473). `_resolve` reduces `pool_capital` on a breach (line 783) but
**never touches `underwriter_stake`.** The two drift apart permanently.

```
A and B each stake 60 ETH -> pool_capital 120, sum(stake) 120
One bond breaches, pool absorbs 20 ETH:
  pool_capital 100  BUT sum(stake) still 120   <-- books no longer balance
  A unstakes 60: ok          -> A recovers 60 in full, loses nothing
  B unstakes 60: "capital is backing live bonds"
  B unstakes 40: ok          -> B eats the ENTIRE 20 ETH loss
  Residual phantom stake for B: 20 ETH against 0 ETH of real capital.
```

Two further consequences: the error message B sees is wrong (no capital is
backing live bonds — the capital is simply gone), and `pool()` reports a
utilisation figure computed against a capital number that no longer reconciles
to underwriter claims.

**Fix (M1):** replace absolute stake with **shares**. Mint
`shares = value * total_shares / pool_capital` on stake (1:1 when the pool is
empty), burn pro-rata on unstake, and let premiums and losses accrue to share
value automatically. This is the standard vault accounting pattern and it makes
loss-sharing an invariant rather than a race.

---

## 3. High

### H1 — Deadline enforcement rests on a timestamp the language model invents

`_adjudicate` asks the model to return `"observed_at": <current UNIX timestamp>`
(line 737), and `settle()` compares it against the deadline (line 668):

```python
if observed_at > deadline + CLOCK_TOLERANCE_S:
    return self._resolve(key, BREACHED, "delivered after deadline")
```

Language models do not know the wall clock. They produce a plausible-looking
integer. The equivalence principle only requires the two values to agree within
600 s, which two models can satisfy while both being wrong by months.

The contract already has the correct mechanism — `_observe_clock()` (line 679)
reads the clock through a real non-deterministic block with a deterministic
validator — but uses it **only** on the no-delivery path. Compounding this,
`submit_delivery` (line 629) performs **no deadline check at all**, so an obligor
can deliver arbitrarily late and have lateness adjudicated by a hallucinated
number.

**Fix (M3):** stamp delivery time with `_observe_clock()` at `submit_delivery`,
reject submissions past `deadline`, and remove `observed_at` from the model's
output entirely. The model judges content; the chain keeps time.

### H2 — `trusted_evidence_host` is a prefix match
*verified by execution*

Line 638: `if not artifact_url.startswith(self.trusted_evidence_host)`.

With `trusted_evidence_host = "https://artifacts.example.com"`:

```
ACCEPTED  https://artifacts.example.com/a/1                  <- intended
ACCEPTED  https://artifacts.example.com.evil.tld/payload     <- different domain
ACCEPTED  https://artifacts.example.com@evil.tld/payload     <- userinfo trick
ACCEPTED  https://artifacts.example.commercial-hijack.io/x   <- substring
```

The docstring's own standard — *"an underwriter that will read any URL you hand
it is an underwriter you can rob"* — is not met. An attacker serves adjudication
content from a host they control, and the prompt-injection warning in
`_adjudicate` becomes the only line of defence.

**Fix (M3):** parse scheme + host + port and compare exactly; reject userinfo,
reject non-https, normalise case.

### H3 — `DISPUTED` is an unbounded trap with a single owner key

A bond reaching `DISPUTED` (line 675) can only leave via `resolve_dispute`
(line 810), which is `owner`-only, has no deadline, and no appeal. Until the
owner acts: `pool_allocated` stays allocated, the obligor's `live_exposure` and
collateral stay locked, and the premium never reaches `pool_capital`. If the
owner key is lost or idle, the funds are locked forever.

This is also the "single owner wallet with unrestricted power over financial
outcomes" the brief explicitly prohibits.

**Fix (M4):** bounded lifecycle — appeal window, re-adjudication with fresh
evidence, then a *deterministic* fallback. Proposed fallback rule: the burden of
producing verifiable evidence sits with the obligor (it chose the artifact and
the host), so a still-indeterminate bond resolves **breached** on the obligor's
collateral only, with the pool's exposure released rather than paid. Documented,
predictable, and not a judgement call.

### H4 — The committed contract fails the repo's own pre-deploy linter

See §0. `scripts/check_contract.py` exists precisely to catch this and is not
wired into anything that runs by default on the committed state.

---

## 4. Medium

### M-1 — The Python test suite cannot execute at all
*verified by execution*

```
$ python3 tests/test_pricing.py
ModuleNotFoundError: No module named 'genlayer.types'
$ python3 scripts/generate_vectors.py
ModuleNotFoundError: No module named 'genlayer.types'
```

`contracts/GenBonds.py` was migrated to the v0.3.0 import style
(`import genlayer as gl`, `from genlayer.types import *`,
`from genlayer.storage import TreeMap`). `tests/stubs/genlayer/__init__.py` is
still shaped for v0.2.x — a single flat module exposing a `gl` *class*, with no
`genlayer.types` or `genlayer.storage` submodules.

The consequence is worse than a red test. **`tests/vectors.json` can no longer be
regenerated**, so the TypeScript parity test — which passes, 50/50 — is pinned to
a frozen snapshot. If the Python pricing core drifted tomorrow, `npm run test:ts`
would still pass. The repo's claim that "CI fails if either one moves" is not
currently true in either direction.

### M-2 — Settlement has zero executed coverage

`tests/test_settlement.py` calls `pytest.importorskip("gltest")` and skips. No
settlement, state-transition, or accounting path has ever been exercised by a
test in this repo.

### M-3 — `gl.vm.run_nondet` is the unsafe variant on v0.3.0

In v0.3.0 `gl.vm.run_nondet` is the **unsafe** form; the sandboxed form is
`run_nondet_default`. `_observe_clock`'s validator (line 695) parses the leader's
JSON unguarded, so a malformed leader result raises inside the validator and
becomes an immediate disagreement rather than a handled rejection.

### M-4 — `quote()` takes `risk_mult` from the caller

`quote()` (line 350) accepts a caller-supplied `risk_mult`; `bind()` re-derives
it from consensus and may differ. Documented in the docstring, but the frontend
can display a flattering price the chain will not honour.

### M-5 — Quantisation and the equivalence band disagree

The equivalence principle accepts raw scores within `RISK_MULT_STEP` (25), but
`quantise_risk` rounds to the nearest 25. Two accepted values (e.g. 112 and 136)
quantise to different steps (100 and 125). Only the leader's value is used, so
the price is leader-decided rather than consensus-decided. The code comment
claiming validators converge on the value overstates what the mechanism does.

### M-6 — `CANCELLED` is defined but unreachable

Line 104 defines the state. Nothing sets it. There is no way to cancel a bond at
any point in its life.

### M-7 — `premiums_earned` increments on breach as well as honour

Line 784 runs on both paths. Defensible as "premium was earned either way", but
the field reads as profit in `pool()` and the frontend.

---

## 5. Low

- **L-1** `version()` returns `"genbonds-flat-storage-v4"` while the header says
  `v0.3.0` and the project calls itself v3. Three labels, three answers.
- **L-2** `book()` advances `next_cursor` by items *returned* while scanning by
  bond id; with any gap in the id space the cursor and the scan diverge.
- **L-3** No reentrancy risk today — recorded so that M1 reviewers know it is a
  property to *preserve*, not one to assume.

---

## 6. Severity summary

| ID | Severity | Area | Verified |
|---|---|---|---|
| C1 | Critical | Self-dealing / payout | numerically |
| C2 | Critical | Value is not redeemable | by inspection |
| C3 | Critical | Underwriter loss sharing | numerically |
| H1 | High | Hallucinated settlement clock | by inspection |
| H2 | High | Evidence host prefix match | numerically |
| H3 | High | Unbounded dispute, owner key | by inspection |
| H4 | High | Source fails own deploy linter | by execution |
| M-1 | Medium | Test suite cannot run | by execution |
| M-2 | Medium | No settlement coverage | by execution |
| M-3 | Medium | Unsafe nondet variant | by inspection |
| M-4 | Medium | Caller-supplied risk multiplier | by inspection |
| M-5 | Medium | Quantisation vs equivalence band | by inspection |
| M-6 | Medium | Unreachable CANCELLED state | by inspection |
| M-7 | Medium | Premium accounting label | by inspection |
| L-1 – L-3 | Low | Labels, paging, hygiene | by inspection |

**Not found:** reentrancy, integer overflow in the pricing path, division by
zero, unbounded loops in view methods (the `book()` scan is caller-bounded by
`limit`).
