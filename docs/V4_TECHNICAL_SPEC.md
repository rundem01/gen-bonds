# GenBonds V4 — Technical Specification

Scope: the contract layer. Frontend, SDK and product surfaces are specified only
where they constrain the contract's interface.

Preserved from v3: the performance-bonding thesis, the actuarial core, the
decayed-reputation model, the pool/collateral split. This is an upgrade, not a
rewrite.

**Revision 2** incorporates architecture decisions D1–D6 as amended by
`V4_ARCHITECTURE_DECISION_REVIEW.md`. Where this spec differs from the decisions
as originally worded, the review states why. Three changes are material: bond
tiers (D1), the `INDETERMINATE` collateral split (D3), and a scaled appeal
window (D4). Revision 2 also fixes a division-by-zero defect in revision 1's
share mechanism, found while reviewing D2.

---

## 1. Contract changes required

Ordered by the gap analysis finding each one closes.

### 1.1 Payout must be real, or must not be claimed (C2)

v3 has one value entry point (`deposit`) and no exit. v4 needs both, and the
exit must be the *only* thing that constitutes payment.

```python
@gl.public.write
def withdraw(self, amount: str) -> None:
    value = int(amount)
    if value <= 0: raise Exception("withdraw must be positive")
    sender = gl.message.sender_address
    self._debit(sender, value)                 # fails if ledger is short
    gl.contract.get_at(sender).emit_transfer(value=u256(value))
```

Two things must hold, and both need verifying against the targeted runtime
before this ships:

1. `emit_transfer` to an EOA is supported on the deployment chain. **Unverified
   at time of writing** — the exact call surface differs across SDK generations
   and must be confirmed on chain 61997 before M1 closes.
2. **Solvency invariants I1–I3** (§1.1a) hold after every state transition.

**Replay protection (D5).** `withdraw` debits before transferring, so a retried
call finds an insufficient ledger and reverts. Tests assert a retried withdrawal
transfers exactly once, and that concurrent withdrawals cannot exceed
`sum(ledger)`.

### 1.1a Complete accounting (D2)

Revision 1's single invariant (`native_balance ≥ sum(ledger) + pool_capital`)
was too coarse: it did not track obligor collateral or settled-unwithdrawn
claims at all. v3 tracks collateral only per bond — it debits at line 547 and
credits back at line 771, with no aggregate anywhere.

**Revision 3 correction.** Revision 2 listed `unpaid_claims` as a line beside
`sum(ledger)`. That double-counts. When a settlement credits the principal, the
payout *is* a ledger entry — counting it again as an unpaid claim demands 23 ETH
of backing for a 13 ETH obligation, reporting a solvent contract as insolvent
and reverting a correct `settle()`. Reproduced in
`docs/audit-repro-concerns.py`. The lines below are mutually exclusive by
construction.

```
ASSETS   (what the contract actually holds)
  native_balance                      the only real number

LIABILITIES (mutually exclusive claims against it)
  sum(ledger)          withdrawable credits, INCLUDING settled payouts
  locked_collateral    obligor collateral held against live bonds
  unearned_premium     premium taken at fund, not yet earned
  pool_capital         underwriter capital, redeemable via shares

MEMO (derived; never summed into the identity)
  pool_allocated       reserved portion of pool_capital;  <= pool_capital
  total_shares         denominator for pool_capital only
  unpaid_claims        REPORTING VIEW over sum(ledger); not a separate line
```

```
I1   native_balance >= sum(ledger) + locked_collateral
                        + unearned_premium + pool_capital
I2   pool_allocated <= pool_capital
I3   (total_shares == 0) == (pool_capital == 0)
I4   pool_allocated + new_exposure <= pool_capital * MAX_UTIL_BPS / 10000
```

**`reserves` is deliberately not a line item.** `pool_allocated` already is the
reserve held against live bonds; a second aggregate for the same obligation is
the double-count D2 asks to avoid. `unpaid_claims` is likewise a *view* —
"the portion of `sum(ledger)` arising from settlements" — not an independent
balance.

### Premium lifecycle: earned, unearned, refundable

v3 debits `premium + collateral` from the obligor at line 547 and adds the
premium to `premiums_earned` only at `_resolve` (line 784). Between those two
points the premium sits in `native_balance` and in **no liability line at all**.
I1 is an inequality so it does not catch the gap, but the contract cannot answer
"what do we owe?" mid-bond, and cannot refund on early termination because it
never recorded the amount.

| Event | `unearned_premium` | `pool_capital` |
|---|---|---|
| `fund()` | `+= premium` | — |
| any terminal state | `−= premium` | `+= premium` (earned) |
| `CANCELLED` / `EXPIRED` before funding | — | — (no premium was taken) |
| pause-induced expiry of an `ACCEPTED` bond | — | — (never funded) |

**Premium is earned at terminal state, not pro-rata over the bond's life.**
Risk attaches in full at `fund()` — the pool is exposed from that instant — so
there is no unearned portion to return on an early honour. Tracking it as a
liability in the interim exists to keep the books complete and to leave a refund
path available if a future decision adds one, not because pro-rata earning is
intended.

**No refund path is specified for a funded bond.** If the pilot needs one (for
example, cancellation by mutual consent before delivery), it is a new decision
with its own test, not an implicit behaviour.

**Rounding.** All share arithmetic floors, and the residual stays in the pool.
Never round in the redeemer's favour.

If `emit_transfer` turns out to be unavailable on the target runtime, the
correct response is **not** to keep an internal ledger and call it coverage. It
is to say so in the UI and the docs: the contract would then be a *pricing and
adjudication* instrument whose settlement leg is unimplemented. That is a
defensible product. Silently implying redeemability is not.

### 1.2 Pool shares replace absolute stake (C3)

```
pool_shares: TreeMap[Address, u256]
total_shares: u256
```

- **stake(v):** `minted = v if total_shares == 0 else v * total_shares // pool_capital`
- **unstake(s):** `value = s * pool_capital // total_shares`, bounded by free capital
- Premiums raise `pool_capital` without minting → every share gains.
- Losses lower `pool_capital` without burning → every share loses, proportionally and immediately.

Loss sharing becomes an arithmetic property rather than a race. `unstake` keeps
its free-capital check so allocated capital still cannot leave.

**Defect found while reviewing D2 — revision 1 of this spec was buggy.** A loss
large enough to zero `pool_capital` leaves `total_shares > 0`, after which
`stake()` divides by zero on every subsequent call and every share redeems zero.
The pool is permanently bricked and only a redeployment recovers it. Reproduced
in `docs/audit-repro-decisions.py`.

**Fix — invariant I3, enforced as wipe-out handling.** When a settlement would
reduce `pool_capital` to zero while shares remain outstanding, burn all shares,
set `total_shares = 0`, and emit a wipe-out event. The next staker then mints
1:1 into a clean pool. Existing holders are not expropriated; their shares were
already worth exactly zero.

**Inflation / donation attack.** The first staker into an empty pool mints 1:1,
so a `MIN_INITIAL_STAKE` floor is required to stop a dust first-stake followed
by a direct value donation that inflates share price against the second staker.
Direct transfers to the contract raise `native_balance` without raising
`pool_capital`, which satisfies I1 (it is an inequality) and cannot be redeemed.

### 1.3 The principal must be a counterparty, not a parameter (C1, D1)

- `principal != obligor` enforced at propose **and** at accept.
- A bond cannot reach `BOUND` without the principal's acceptance (§2, §3).
- `_resolve` pays the principal from accounted sources only:
  `collateral` (seized) + `pool_exposure` (de-allocated), never a bare credit of
  `face` conjured at settlement time. The two are equal by construction
  (`face = collateral + pool_exposure`), so this changes no economics — it makes
  the source of every unit explicit and assertable.

#### Two bond tiers (D1)

Distinct addresses are not proof of independence, so admission control is scoped
to the tier that can actually lose someone else's money.

| | `COLLATERAL_ONLY` | `POOL_BACKED` |
|---|---|---|
| Collateral | `== face` | `collateral_bps(loss_rate)` of face |
| Pool exposure | **zero** | `face − collateral` |
| Admission | **open, permissionless** | allowlisted |
| Exposure caps | none needed | per-counterparty and per-pair |

`COLLATERAL_ONLY` is self-dealing-proof by construction: with zero pool
exposure, an attacker controlling both legs recovers exactly its own collateral
and is out the premium, at any size. It requires no trust assumption and no
governance decision, and is the tier that can ship first.

`POOL_BACKED` carries real third-party exposure. **Allowlisting does not make
collusion unprofitable** — two genuinely distinct, separately-admitted entities
with a private agreement extract the same +11.148 ETH per cycle on a 20 ETH
bond. What admission control buys is *attribution* (legal recourse) and
*rate-limiting* (bounded loss). The spec states this plainly rather than
implying the allowlist is a security boundary.

Exposure is bounded by `max_exposure_per_counterparty_bps` and
`max_exposure_per_pair_bps`, checked against `agent_live_exposure` at fund time.
The tier is part of `terms_hash`.

#### Dynamic exposure across repeated lifecycles

Per-bond caps are static; pool capital is not. `concentration_load_bps` is
priced once at fund time and never repriced, so bonds written when the pool was
healthy stay priced that way after it takes a loss:

| | pool_capital | live_exposure | utilisation |
|---|---|---|---|
| after 6 bonds | 100 ETH | 42 ETH | 42% |
| after a 40 ETH loss | 60 ETH | 42 ETH | **70%** |

Nothing in v3 or in revision 2 notices this. **Invariant I4** adds the missing
aggregate check at fund time:

```
pool_allocated + new_exposure <= pool_capital * MAX_UTIL_BPS / 10000
```

Per-bond and per-pair caps bound a single counterparty; I4 bounds the book.
Both are required — neither implies the other. Existing bonds are not repriced
(their terms are agreed and hashed); I4 instead refuses *new* exposure until
utilisation recovers.

### 1.4 The chain keeps time, the model judges content (H1)

- `submit_delivery` stamps `delivered_at` via `_observe_clock()` and **rejects
  submissions after `deadline`**.
- `observed_at` is removed from the adjudication prompt and its equivalence
  criteria entirely.
- Settlement compares `delivered_at` (chain-observed) to `deadline` (agreed).
- `_observe_clock` moves to `run_nondet_default` and its validator guards
  parsing (M-3).

### 1.5 Exact-origin evidence host (H2)

Parse and compare scheme, host and port. Reject userinfo (`@`), reject non-https,
normalise host case. Prefix matching is removed.

---

## 2. Bond lifecycle and state transitions

v3 has six states, one unreachable, and binds in a single call with no
counterparty consent. v4 separates *agreement* from *binding* from *delivery*.

D4 adds a provisional stage: **no value moves on a first verdict.** Settlement
becomes irreversible only at finalisation, which is what makes the appeal right
meaningful rather than cosmetic.

```
          propose()          accept()           fund()
 (none) ───────────▶ PROPOSED ────────▶ ACCEPTED ───────▶ BOUND
                        │                   │                │
            cancel()    │        expire()   │   submit_delivery()
                        ▼                   ▼                ▼
                    CANCELLED           EXPIRED          DELIVERED
                                                             │
                                                        settle()
                                      ┌──────────────────────┴──────────────────┐
                                      ▼                                         ▼
                           PROVISIONAL_HONORED                       PROVISIONAL_BREACHED
                                      │                                         │
                                      └──────────────┬──────────────────────────┘
                                                     │
                                   appeal window (bonded, one appeal per party)
                                                     │
                          ┌──────────────────────────┼──────────────────────────┐
                     no appeal                   appeal filed              (window ends)
                          │                          │
                          │                  re-adjudication (one round)
                          │                          │
                          ▼              ┌───────────┼───────────┐
                     auto-finalise       ▼           ▼           ▼
                          │          HONORED     BREACHED  INDETERMINATE
                          └──────────────┴───────────┴───────────┘
                                         all terminal; value moves here
```

| State | Meaning | Who can move it | Capital effect |
|---|---|---|---|
| `PROPOSED` | One party has published terms | counterparty (accept), proposer (cancel) | none |
| `ACCEPTED` | Both parties bound to the same `terms_hash` | obligor (fund) | none |
| `BOUND` | Premium + collateral taken, pool capital allocated | obligor (deliver), anyone (settle after deadline) | allocated |
| `DELIVERED` | Artifact committed before deadline | anyone (settle) | allocated |
| `PROVISIONAL_HONORED` | First verdict, appealable | either party (appeal), anyone (finalise after window) | allocated, **nothing moves** |
| `PROVISIONAL_BREACHED` | First verdict, appealable | either party (appeal), anyone (finalise after window) | allocated, **nothing moves** |
| `HONORED` | Final: criteria satisfied | terminal | released, collateral returned, premium earned |
| `BREACHED` | Final: criteria unmet, nothing delivered, or evidence mutated | terminal | collateral seized, exposure paid out |
| `INDETERMINATE` | Final: delivered, genuinely unjudgeable after appeal | terminal | collateral split, **no pool payout**, exposure released |
| `CANCELLED` | Withdrawn before acceptance | terminal | none |
| `EXPIRED` | Accepted but never funded before deadline | terminal | none |

`BOUND → settle()` with no delivery and a passed deadline resolves
`PROVISIONAL_BREACHED`. Non-delivery is deterministic, needs no model, and can
never reach `INDETERMINATE`. `DELIVERED` exists so lateness is decided by the
chain's record of when the artifact arrived, not re-derived at settlement.

**Appeal window (D4, amended).** A flat 72h window costs roughly 75% of
underwriter throughput on a 24h task, because pool capital stays allocated for
the whole lifecycle:

| Scenario | Locked | Turns/yr | Utilisation loss |
|---|---|---|---|
| No appeal (v3) | 24h | 365 | 0% |
| Flat 72h window | 96h | 91 | **75%** |
| Appeal used | 168h | 52 | 86% |
| Both parties appeal | 240h | 36 | 90% |

The window therefore **scales with the task**:
`appeal_window = clamp(duration_hours, 6h, 72h)`, agreed in `terms_hash`. Short
agent-to-agent tasks keep their throughput; long high-value engagements keep the
full 72h protection.

**Appeals are bonded.** An unbonded appeal is a free denial-of-settlement: the
losing party pays only gas to delay payment and keep capital locked. The
appellant posts `appeal_bond_bps` (proposed 10% of face), forfeited to the
counterparty if the appeal fails and returned if it succeeds. One appeal per
party, one re-adjudication round, then final.

**Accessibility.** A bond that cannot be afforded is not a right. At 10% of
face, a 1000 ETH bond demands 100 ETH from a party that has just been told it
owes money — and the losing party is frequently the one short of cash. Left
unaddressed, D4's protection becomes a privilege of the well-capitalised. Three
mitigations, all specified:

- `appeal_bond = min(face * appeal_bond_bps / 10000, APPEAL_BOND_CAP)` so large
  bonds stay appealable.
- Zero bond below `MIN_BONDED_FACE` — griefing a small bond is not worth the gas.
- **Zero bond on the first appeal of an `INDETERMINATE` verdict**, where neither
  party is at fault and the griefing incentive is weakest.

Successful appeals return the bond in full, which is already specified.

---

## 3. How both agents agree to the same terms

The canonical commitment. Either party may propose; the other accepts by
re-submitting the identical field set. The contract hashes both and requires a
match — neither party can alter a term after the other has agreed to it.

```
terms = {
  task_id,            # unique, proposer-supplied, uniqueness enforced on chain
  principal,          # address
  obligor,            # address, != principal
  criteria_hash,      # keccak of the acceptance criteria text
  face_value,         # wei
  collateral_required,# wei, derived from the obligor's record at propose time
  premium_quoted,     # wei
  deadline,           # unix seconds
  evidence_host,      # exact origin admissible for this bond
  dispute_terms,      # appeal window seconds + fallback rule id
  contract_version,   # pins the semantics the parties agreed to
  chain_id            # settlement domain
}
terms_hash = keccak(canonical_json(terms))
```

- The full criteria text is stored once at propose time; `criteria_hash` is what
  the agreement binds, and `_adjudicate` judges against the stored text whose
  hash matches. v3's weakness was that criteria lived only as a free string with
  nothing pinning it to the counterparty's consent.
- `accept()` recomputes the hash from the accepting party's own submitted terms.
  A mismatch is a revert, not a merge. This is the mechanism that makes "both
  counterparties accepted exactly the same terms" checkable rather than assumed.
- `premium_quoted` is binding only within a quote-validity window; past it, the
  proposal must be re-quoted. Prevents an obligor sitting on a stale favourable
  price while its record deteriorates.
- `fund()` re-derives the price and reverts if it has moved beyond the agreed
  tolerance — the obligor cannot bind at a price neither party saw.

**Signature scheme.** On GenLayer the transaction sender is already
authenticated by the node, so `gl.message.sender_address` *is* the signature for
same-chain acceptance; no additional EIP-712 layer is required for v4's scope.
Off-chain pre-signed acceptance (so an agent platform can batch) is a v5 concern
and is deliberately out of scope here — adding a second authentication path
before the first one is tested would widen the attack surface for no immediate
product gain.

---

## 4. Evidence: commitment and verification

Evidence is committed, then verified. v3 did neither — it stored a URL and
fetched whatever was there at settlement time.

**At `submit_delivery`:**
1. Validate the URL against the bond's `evidence_host` by exact origin.
2. Fetch once through consensus; compute `artifact_hash` over the retrieved bytes.
3. Store `artifact_url`, `artifact_hash`, `delivered_at` (chain clock).
4. Reject if `delivered_at > deadline`.

**At `settle`:**
1. Re-fetch and re-hash. If the hash differs from the commitment, the artifact
   changed after submission → `BREACHED` with reason `EVIDENCE_MUTATED`. This is
   the check that stops an obligor swapping the artifact between delivery and
   adjudication.
2. Judge the (now hash-pinned) content against the stored criteria.

### Availability (concern 9) — the delivered content is the evidence of record

Revision 3 specified the re-fetch but not what happens when it **fails** — host
down, DNS gone, 404, timeout. Every intuitive rule is gameable:

| Rule on fetch failure | Gamed by | How |
|---|---|---|
| Revert / retry forever | obligor | kills its own host; `settle()` never completes and pool capital is locked indefinitely |
| Treat as `BREACHED` | principal | DoSes the obligor's host and collects a face value it did not earn |
| Treat as `INDETERMINATE` | obligor | kills its own host to convert a certain breach into a 50/50 split |

The third is the serious one, because it **reopens the D3 free option through a
different door**. On a 10 ETH bond: honest breach costs 4.266 ETH, self-DoS
costs 2.766 ETH — a 1.5 ETH saving for taking down your own server.

**Resolution: availability is a delivery-time duty, already discharged.** The
contract stores the fetched content (bounded by the adjudication truncation
budget) at `submit_delivery`, not merely its hash.

```
re-fetch succeeds, hash matches   -> adjudicate the re-fetched content
re-fetch succeeds, hash differs   -> BREACHED (EVIDENCE_MUTATED)
re-fetch fails                    -> adjudicate the content stored at delivery
```

Neither party gains anything by interfering with the host after delivery, and
no outcome depends on a third party's uptime. The cost is on-chain storage of
the truncated artifact; that is the right trade, because it closes two attack
routes and removes an external liveness dependency from settlement.

**Determinism first.** Where a criterion is mechanically checkable — a file
exists, a hash matches, a JSON schema validates, a number is within bounds — it
is checked in Python, not by a model. The model is reserved for criteria that
genuinely require judgement. The brief's rule applies: *do not use model
consensus where deterministic validation establishes the outcome more cheaply
and reliably.*

**Prompt injection.** Keep v3's framing, and add: the artifact is truncated to a
fixed budget, the criteria are injected *before* the artifact in the prompt, and
the verdict schema is closed (three literals). A model returning anything else
yields `DISPUTED`, never a payout.

---

## 5. Settlement and disputes

### Settlement arithmetic

Unchanged economically from v3, made explicit in source:

| Outcome | Obligor | Principal | Pool |
|---|---|---|---|
| `HONORED` | collateral returned | — | `+premium` |
| `BREACHED` | collateral seized | `+face` | `+premium − pool_exposure` |

with `face = collateral + pool_exposure` asserted at resolution rather than
assumed.

### Dispute lifecycle (bounded)

1. First verdict → `PROVISIONAL_HONORED` / `PROVISIONAL_BREACHED`. No value moves.
2. **Appeal window** = `clamp(duration_hours, 6h, 72h)`. Either party may appeal
   once, posting `appeal_bond_bps` and optionally submitting corrected evidence.
3. **One re-adjudication round** against the same criteria.
4. No appeal within the window → the provisional verdict finalises
   automatically, callable permissionlessly by anyone.
5. **No owner key anywhere in the path.** `resolve_dispute` as a unilateral
   owner power is removed. Finality comes from bounded time plus a deterministic
   outcome table, not from anyone showing up.

### Indeterminate outcomes (D3, amended)

Revision 1 resolved every unjudgeable bond as `BREACHED`. D3 is right that this
is wrong — an obligor whose evidence host went down is not a proven breacher.
But the literal remedy, returning collateral in full, creates a worse problem.

**Why full return cannot work.** On a 10 ETH bond with 3 ETH collateral and
1.286 ETH premium:

| Strategy | Obligor loses |
|---|---|
| Honest breach | collateral 3.00 + premium 1.286 = **4.286** |
| Deliberately unjudgeable delivery | premium only = **1.286** |

Gaming adjudication saves 70% of the downside, so every obligor heading for a
breach is better off producing an ambiguous artifact than an honest failure.
Ambiguity becomes the dominant strategy and the reputation signal — the product
— stops tracking reliability.

**Resolution: split the outcome by cause.**

| Cause | Outcome | Collateral | Premium | Pool |
|---|---|---|---|---|
| Nothing delivered before deadline | `BREACHED` | seized | earned | pays `pool_exposure` |
| Evidence mutated after commitment | `BREACHED` | seized | earned | pays `pool_exposure` |
| Delivered, genuinely inconclusive after appeal | `INDETERMINATE` | **split 50/50** | earned | **pays nothing** |

Non-delivery is deterministic and is not an adjudication failure. Evidence
mutation is the obligor's own act. Both remain `BREACHED`.

For genuine `INDETERMINATE`:
- **No pool payout.** The principal is not paid from underwriter capital on an
  unproven claim; `pool_exposure` returns to free capital.
- **Collateral splits 50/50** between obligor and principal. The obligor
  recovers half, so it is not treated as a proven breach; it forfeits half, so
  ambiguity is not free. The ratio is an economic policy choice (F6), not a
  technical one.
- Premium is earned by the pool — the underwriting service was rendered.
- **Reputation:** `INDETERMINATE` increments a *separate* counter, not
  `weighted_failures`. Repeated indeterminates raise the agent's price through a
  distinct ambiguity load, pricing the behaviour without labelling it fraud.

### Emergency pause (D6)

`paused` gates **only** propose, accept, fund and stake — the taps that create
new exposure. Everything else continues, because a pause that stops settlement
withholds payment from a principal who is owed, which is the unrestricted
control over claims that D6 forbids.

| Action | Under pause |
|---|---|
| propose / accept / fund | **paused** |
| stake | paused |
| `submit_delivery` | continues — blocking it forces an unavoidable breach |
| `settle`, appeal, finalise | continues — the principal is owed |
| `unstake`, `withdraw` | **never pausable, in any state** |

- **Auto-expiry.** A pause lapses after `PAUSE_MAX_DURATION` (proposed 14 days)
  unless renewed. A lost or hostile key cannot freeze the protocol indefinitely.
- **Split authority.** A guardian may pause; unpausing or renewing requires the
  separate governance role. Pause cannot move funds, change a verdict, or block
  an exit.
- **Existing obligations.** Every live bond runs to its normal terminal state.
  Pause creates no new state and cancels nothing.

#### Safe resumption

Expiry is not resumption. State goes stale while paused, and resuming blind
re-exposes the pool before anyone has reviewed why it was paused.

| What | Staleness | Handling |
|---|---|---|
| `PROPOSED` bonds | quote may be far out of date | all `PROPOSED` expire on pause; re-propose required |
| `ACCEPTED`, unfunded | price agreed pre-pause | `fund()` re-derives and reverts past tolerance (already specified) |
| `pool_capital` | may have fallen via settlements during the pause | I4 utilisation check at fund time |
| agent reputation | settlements during pause moved loss rates | none needed — priced at fund time, which is post-resume |
| **deadlines** | an `ACCEPTED` bond's deadline can lapse while funding is paused | resolves `EXPIRED`, no penalty either side — no collateral was ever taken |

**Resumption is gradual.** On unpause, `MAX_UTIL_BPS` is reduced for a cooldown
window, so free capital is not immediately re-exposed in full before the cause
of the pause has been reviewed. The cooldown expires on its own; it needs no
second intervention.

Accepted limitation: a pause that cannot stop settlement cannot contain a bug
that drains funds *through* settlement. Containment for that case is the pilot
exposure cap, not a freeze — the alternative hands the pauser power over claims.

### Mutualisation: a disclosed property, not a defect

Shares socialise losses across whoever holds them at settlement, but exposure
is underwritten at fund time. The two do not coincide:

```
 t0  A stakes 100          -> pool 100, price 1.000
 t1  bond binds, 50 ETH exposure. A alone underwrites it.
 t2  B stakes 100          -> pool 200, price 1.000
 t3  bond breaches, -50    -> pool 150, price 0.750
     A redeems 75 (loss 25)    B redeems 75 (loss 25)
```

B bears half a loss from a bond bound before it arrived; symmetrically, a
staker who exits before settlement escapes a loss from exposure it did
underwrite.

Full epoch accounting — snapshotting share ownership per bond — would fix this
and costs an unbounded per-bond ownership map. **For the pilot this is accepted
and disclosed**, because it is how a mutual insurer works and the scale does not
justify the storage. If the pilot shows stakers timing entry around known
settlements, the fallback is a lock-up: shares staked while `pool_allocated > 0`
cannot exit until allocation drains below their entry watermark. That is F11.

---

## 6. Handling v3 deployments and records

**No in-place upgrade. No state migration.**

- GenLayer contracts are not upgradeable in place; v4 deploys to a **new
  address**, and `0x88dbAe…` is left untouched and read-only.
- **Ledger balances are not migrated.** They are currently non-redeemable (C2).
  Importing them into a contract that *can* pay out would mint real liabilities
  from a broken ledger, including any produced by C1. They stay where they are.
- **Reputation is not migrated.** v3 agent records are manipulable by C1 — an
  attacker could have farmed a favourable or unfavourable record at will. v4
  starts every agent at the beta prior. This is a real cost (the pricing model is
  worth less without history) and it is the correct trade.
- **Evidence is preserved, and relabelled.** `README.md`, `SUBMISSION.md` and the
  settled transaction stay as the historical record of v3. `tests/onchain.test.ts`
  keeps its vectors, retagged as *v3 historical pins* — they remain valid
  evidence that the pricing model predicted a real on-chain outcome, which is
  true of v4's actuarial core too, since it is unchanged.
- **`version()`** returns a single unambiguous string tied to the release tag,
  and the frontend refuses to operate against an instance whose `version()` it
  does not recognise.

---

## 7. Explicitly out of scope for v4

Named so they are decisions rather than omissions: no token, no DAO, no
secondary market for bonds, no multichain deployment, no off-chain signed
acceptance, no stablecoin settlement contract. Each would widen the security
surface before the core is tested.
