# V4 Architecture Decision Review (D1–D6)

Contract/security review of the six proposed decisions, against
`contracts/GenBonds.py` @ `47e7028` and the economic model it implements.

Reviewed as instructed: not accepted blindly. Four of the six need amendment
before they are safe to implement, and one of them (**D2**) exposed a
division-by-zero bug in the share mechanism I proposed in the previous spec.

> **Revision note (2026-11-24).** This document records the review as of
> 2026-11-23. The balance sheet proposed in §D2 below was refined again in
> `V4_TECHNICAL_SPEC.md` revision 3: `unpaid_claims` was demoted from a
> liability line to a reporting view (it double-counted settled payouts against
> `sum(ledger)`), `unearned_premium` was added, and invariant **I4** —
> aggregate utilisation — was introduced. **Where this document and spec
> revision 3 differ on accounting, the spec governs.** The verdicts, the
> reasoning and the F-decisions below are unchanged.

Every quantitative claim below is reproduced by `docs/audit-repro-decisions.py`.

| | Decision | Verdict |
|---|---|---|
| D1 | Self-dealing / admission | **Accept with major amendment** — the allowlist does not do what the decision says it does |
| D2 | Solvency accounting | **Accept with amendment** — drop `reserves`; it double-counts. Caught a real bug in the prior spec |
| D3 | Indeterminate disputes | **Accept with hard amendment** — full collateral return creates a 70% free option |
| D4 | Provisional verdicts, appeals | **Accept with amendment** — appeals must be bonded; the capital cost is large and must be priced |
| D5 | Prove real settlement | **Accept unreserved** — already the M1.8 gate |
| D6 | Emergency pause | **Accept with precise scope** — a pause that stops settlement is expropriation, not safety |

---

## D1 — Self-dealing and admission control

### 1. Technically feasible?

Yes, all three parts: a `TreeMap[Address, bool]` admission registry, a
per-counterparty exposure cap checked at bind, and a collateral-only bond tier
that forces `collateral == face`.

### 2. Does it create new vulnerabilities?

**Yes — one serious, and it is a direct conflict with D6.** An admission
registry needs a controller. Whoever controls admission controls who may draw on
pool capital. That is a privileged financial role, and D6 explicitly forbids
"unrestricted control." Two separate privileged roles (admitter, pauser) now
exist where v3 had one (`owner`), which is a larger trusted surface, not a
smaller one. This needs an explicit governance answer, not a silent `owner`
default.

Second, smaller: a per-counterparty cap is evadable by an attacker who can
obtain multiple admissions. The cap binds admissions, not humans.

### 3. Economic and product trade-offs

**The decision's framing is wrong in an important way, and the correction is
valuable.** D1 says to restrict pool-backed bonds to approved counterparties and
give collateral-only bonds "a broader admission policy." The numbers say
collateral-only bonds need *no* admission policy at all:

```
 face    1 ETH | collateral    1.00 | premium  0.1146 | pool pays 0.00 | NET  -0.1146 ETH
 face   10 ETH | collateral   10.00 | premium  1.1460 | pool pays 0.00 | NET  -1.1460 ETH
 face  100 ETH | collateral  100.00 | premium 11.4600 | pool pays 0.00 | NET -11.4600 ETH
```

With `pool_exposure == 0`, a self-dealing attacker recovers exactly its own
collateral and is out the premium. The attack is unprofitable *by construction*,
at any size, with no trust assumption. **Collateral-only bonds are safe for fully
open, permissionless admission.** That is a shippable product tier on day one,
not a lesser fallback — and it is the only tier that can launch without a
governance decision about who approves whom.

Conversely, the allowlist is weaker than the decision implies:

```
 Two separately-onboarded, genuinely distinct legal entities that collude:
 face 20.0 ETH, collateral 6.0, premium 2.8520
 joint profit to the colluding PAIR: +11.1480 ETH per cycle
```

Distinct wallets, distinct legal entities, both legitimately admitted, private
profit-sharing agreement. The allowlist admits them and the attack is unchanged.
**Allowlisting does not make collusion unprofitable. It makes it attributable and
rate-limited.** Those are real mitigations — attribution supports legal recourse,
rate-limiting bounds the loss — but they are operational controls, not
cryptographic ones, and the spec must not claim otherwise.

The per-counterparty cap is what actually bounds the damage:

| Cap (% of pool) | Max loss per bond | Bonds to drain pool |
|---|---|---|
| 5% | 5.00 ETH | 20 |
| 10% | 10.00 ETH | 10 |
| 25% | 14.00 ETH | 7 |

### 4. Specification changes required

1. **Two tiers, explicitly.** `COLLATERAL_ONLY` (`collateral == face`,
   `pool_exposure == 0`, open admission) and `POOL_BACKED` (allowlisted,
   capped). The bond type is part of `terms_hash`.
2. `principal != obligor` enforced at propose and at accept.
3. Admission registry gating `POOL_BACKED` only.
4. `max_exposure_per_counterparty_bps` and `max_exposure_per_pair_bps`, checked
   against `agent_live_exposure` at fund time.
5. **Honest language**: the spec states that admission control is an operational
   mitigation against collusion, not a proof of independence.

### 5. Tests

- Self-dealing on `COLLATERAL_ONLY` nets ≤ `−premium` across 100 randomised sizes.
- Admitted colluding pair cannot exceed the pair cap; loss is bounded at the cap.
- `principal == obligor` reverts at both propose and accept.
- Exposure cap holds under concurrent binds from the same counterparty.
- Removing admission mid-bond does not strand a live bond.

### 6. Founder approval required

- **Who controls admission**, and how that is reconciled with D6's prohibition.
- Cap values (`5% / 10% / 25%`).
- Whether the open `COLLATERAL_ONLY` tier ships at launch — recommended, since it
  is the only tier with no governance dependency.

---

## D2 — Solvency and complete accounting

### 1. Technically feasible?

Yes.

### 2. Does it create new vulnerabilities?

**D2 found one that already existed in my own proposal, which is why it was
right to ask.** `V4_TECHNICAL_SPEC` §1.2 specified:

```
minted = v * total_shares // pool_capital
```

```
 start: shares 120, capital 120
 after total loss: shares 120, capital 0
 >>> ZeroDivisionError: integer division or modulo by zero
```

A full pool loss leaves `total_shares > 0` and `pool_capital == 0`. Every
subsequent `stake()` divides by zero and reverts; every share redeems zero. The
pool is permanently bricked, and the only recovery is a new deployment. This is
exactly the "zero-asset recovery" case D2 names, and I had not handled it.

Second risk introduced by D2 itself: **`reserves` as a separate line
double-counts.** `pool_allocated` already *is* the reserve held against live
bonds. Tracking a second aggregate for the same obligation is the error D2 is
trying to prevent.

### 3. Trade-offs

More storage writes per transition (gas), and a stricter invariant will reject
some sequences that v3 accepted silently. Both are correct costs.

### 4. Specification changes required

**Replace §1.1's simplified invariant with a non-overlapping balance sheet:**

```
ASSETS   (what the contract actually holds)
  native_balance                       the only real number

LIABILITIES (claims against it)
  sum(ledger)           user withdrawable credits
  locked_collateral     obligor collateral held against live bonds
  pool_capital          underwriter capital, redeemable via shares
  unpaid_claims         settled but not yet withdrawn

MEMO (derived; never summed into the identity)
  pool_allocated        reserved portion of pool_capital;  <= pool_capital
  total_shares          denominator for pool_capital only
```

```
INVARIANT I1  native_balance >= sum(ledger) + locked_collateral
                                + pool_capital + unpaid_claims
INVARIANT I2  pool_allocated <= pool_capital
INVARIANT I3  (total_shares == 0) == (pool_capital == 0)
```

- **I3 is the fix for the brick.** On a loss that would zero `pool_capital` while
  shares remain, burn all shares and reset `total_shares = 0`, recording the
  wipe-out event. The next staker then mints 1:1 into a clean pool. Existing
  holders are not expropriated — their shares were already worth zero.
- `locked_collateral` becomes a tracked aggregate. v3 has none: collateral is
  debited at line 547 and credited back at 771, with no total anywhere.
- **Rounding:** all share arithmetic floors, and the residual stays in the pool.
  Never round in the redeemer's favour — that is the classic vault donation
  attack. First staker mints 1:1; a minimum initial stake blocks inflation
  attacks on an empty pool.
- `reserves` is **not** added as a line item. `pool_allocated` is that number.

### 5. Tests

- **Property test:** I1, I2, I3 asserted after every transition in a randomised
  500-step run mixing deposit/stake/unstake/bind/settle/withdraw.
- Full-loss then re-stake: pool recovers, no revert, no division by zero.
- Donation attack: direct value transfer to the contract does not let a staker
  redeem more than they put in.
- Rounding: 1000 random stake/unstake cycles never increase `sum(redeemable)`
  above `pool_capital`.
- Withdrawal with `unpaid_claims` outstanding cannot breach I1.

### 6. Founder approval required

- Minimum initial stake (inflation-attack floor).
- Whether a wiped pool auto-resets (recommended) or requires redeployment.

---

## D3 — Indeterminate disputes

### 1. Technically feasible?

Yes.

### 2. Does it create new vulnerabilities?

**Yes, and it is severe if implemented as literally worded.** D3 says an
unresolved verdict must not be labelled `BREACHED` and must have "explicit
collateral/premium treatment." If `INDETERMINATE` returns collateral in full:

```
 Obligor takes a job it expects to fail. Three strategies:
   honest breach        -> loses collateral 3.00 + premium 1.2860 = 4.2860
   deliberate ambiguity -> loses only premium 1.2860
   SAVING from gaming adjudication: 3.0000 ETH (70% of its downside)
```

Every obligor heading for a breach is better off producing a deliberately
unjudgeable artifact than an honest failure. Adjudication ambiguity becomes the
dominant strategy, and the reputation signal — the actual product — stops
tracking reliability.

My previous spec resolved this by calling it `BREACHED`. D3 is right that this
is wrong (it defames an obligor whose evidence host merely went down). But the
fix cannot be full collateral return.

### 3. Trade-offs

This is a genuine three-way tension: **do not punish the blameless**, **do not
reward ambiguity**, **do not leave funds locked**. No allocation satisfies all
three perfectly. The proposal below trades a small, bounded unfairness to a
blameless obligor against removing the free option entirely.

### 4. Specification changes required

**Split the outcome by cause, which D3 correctly demands:**

| Cause | Outcome | Collateral | Premium | Pool |
|---|---|---|---|---|
| Nothing delivered before deadline | `BREACHED` | seized | earned | pays `pool_exposure` |
| Evidence mutated after commitment | `BREACHED` | seized | earned | pays `pool_exposure` |
| Delivered, criteria genuinely inconclusive after appeal | `INDETERMINATE` | **partially forfeited** | earned | **pays nothing** |

Non-delivery is deterministic and is not an adjudication failure — it needs no
model and must never reach `INDETERMINATE`. Evidence mutation is the obligor's
own act. Both stay `BREACHED`.

For genuine `INDETERMINATE`:
- **No pool payout.** The principal is not paid from pool capital on an
  unproven claim. `pool_exposure` is released back to free capital.
- **Collateral splits**, proposed `50/50` between obligor and principal. The
  obligor recovers half, so it is not treated as a proven breach; it forfeits
  half, so ambiguity is not free. The principal receives partial compensation for
  a delivery it could not verify.
- Premium is earned by the pool — the underwriting service was rendered.
- **Reputation:** `INDETERMINATE` records to a *separate* counter, not
  `weighted_failures`. Repeated indeterminates raise the agent's price through a
  distinct ambiguity load, which prices the behaviour without labelling it fraud.

The split ratio is an economic policy choice, not a technical one. 50/50 is a
starting proposal.

### 5. Tests

- Non-delivery never yields `INDETERMINATE` under any model output.
- Mutated evidence yields `BREACHED`, never `INDETERMINATE`.
- Expected-value test: deliberate ambiguity is never cheaper than honest breach
  across the full premium/collateral grid.
- `INDETERMINATE` pays zero from pool capital in all cases.
- Repeated `INDETERMINATE` raises the agent's next premium.
- Every `INDETERMINATE` path returns `pool_allocated` and `live_exposure` to zero.

### 6. Founder approval required

- **The collateral split ratio.** Primary open question in D3.
- Whether the ambiguity load feeds the public `price_of_trust` output.

---

## D4 — Provisional verdicts and appeals

### 1. Technically feasible?

Yes.

### 2. Does it create new vulnerabilities?

**Yes: unbonded appeals are a free denial-of-settlement.** The losing party pays
only gas to delay payment and keep the counterparty's capital locked. With two
parties and multiple rounds this compounds.

### 3. Trade-offs — the largest economic cost of the six

Pool capital is allocated for the entire bond lifecycle. Appeal windows extend
it directly:

| Scenario | Capital locked | vs base | Turns/yr | Utilisation loss |
|---|---|---|---|---|
| v3 today, no appeal | 24h | 1.0× | 365 | 0% |
| One 72h appeal window | 96h | 4.0× | 91 | **75%** |
| Appeal used, re-adjudicated | 168h | 7.0× | 52 | 86% |
| Both parties appeal | 240h | 10.0× | 36 | **90%** |

A 72h window on a 24h task cuts underwriter throughput by roughly four. Either
premiums rise to compensate or underwriter yield falls by a similar factor. The
72h figure is reasonable for high-value human-reviewed disputes and badly
mismatched to fast agent-to-agent tasks.

**Recommendation: scale the appeal window to the task, not a flat 72h.**
`appeal_window = clamp(duration_hours, 6h, 72h)`, agreed in `terms_hash`. A 1h
task gets a 6h window; a week-long engagement gets 72h. This preserves D4's
protection where the stakes justify it without destroying throughput on the
short tasks that are the realistic agent-economy use case.

### 4. Specification changes required

1. Verdicts enter `PROVISIONAL_HONORED` / `PROVISIONAL_BREACHED`. No value moves.
2. Either party may appeal once, within the window, by posting an **appeal bond**
   (proposed 10% of face). Forfeited to the counterparty if the appeal fails,
   returned if it succeeds.
3. One re-adjudication round only. Outcome is final.
4. No appeal within the window → provisional verdict finalises automatically and
   permissionlessly.
5. `appeal_window` and `appeal_bond_bps` are fields in `terms_hash`.
6. Settlement is **irreversible only after finalisation**, which is what makes
   D4's protection real.

### 5. Tests

- No value moves in a provisional state.
- Appeal after the window reverts.
- Failed appeal forfeits the bond; successful appeal returns it.
- Second appeal by the same party reverts.
- No appeal → auto-finalises, callable by anyone.
- Capital is fully released on every terminal path including the appeal paths.
- Bounded-time test: no bond can remain non-terminal past
  `deadline + appeal_window + adjudication_window`.

### 6. Founder approval required

- **Flat 72h vs the scaled window** (recommended).
- Appeal bond size (proposed 10% of face).
- Whether a successful appellant also receives compensation beyond bond return.

---

## D5 — Financial settlement must be proven

### 1. Technically feasible?

Unknown, and that is the point. Already the M1.8 gate.

### 2. Does it create new vulnerabilities?

No. It removes the most dangerous possible claim — representing a ledger entry
as a payment.

### 3. Trade-offs

A negative result (no native transfer on chain 61997) means v4 cannot offer
pool-backed financial guarantees on that runtime. The honest fallback is to ship
as a **pricing and adjudication instrument with an unimplemented settlement
leg** and say so, which remains a defensible product. Note that
`COLLATERAL_ONLY` bonds are affected identically — they also need a working
transfer to return collateral.

### 4. Specification changes required

Add to §1.1: replay protection on withdrawals (nonce or balance-delta check, no
double-spend on retry), a reconciliation read exposing all four liability lines
for external audit, and a recorded on-chain transaction hash proving an EOA
received value before any pool-backed tier is enabled.

### 5. Tests

- `deposit → stake → unstake → withdraw` returns the full amount, verified by
  **on-chain balance delta**, not a returned receipt.
- Retried withdrawal transfers once.
- Concurrent withdrawals cannot exceed `sum(ledger)`.
- Reconciliation read matches independently computed totals after a 500-step run.

### 6. Founder approval required

Only the fallback positioning, if M1.8 returns negative.

---

## D6 — Emergency controls

### 1. Technically feasible?

Yes, and this is the right shape — "pause new exposure" is far narrower than an
admin kill switch.

### 2. Does it create new vulnerabilities?

**Yes, if the pause scope is drawn even slightly too wide.** A pause that blocks
settlement is not a safety control; it withholds payment from a principal who is
owed — precisely the "unrestricted control over claims or funds" D6 forbids.

| Action | Under pause | Why |
|---|---|---|
| propose / accept / fund | **must pause** | this is the new-exposure tap |
| `submit_delivery` | **must continue** | obligor is mid-obligation; blocking forces an unavoidable breach |
| `settle`, finalise | **must continue** | principal is owed; pausing is expropriation |
| appeal, resolve dispute | **must continue** | else pause freezes disputed funds indefinitely |
| `unstake` free capital | **must continue** | else pause holds underwriter capital hostage |
| `withdraw` | **must continue** | same |
| deposit / stake | may pause | no safety need either way |

Second vulnerability: a stolen pause key. If pause were indefinite and blocked
exits, one compromised key locks the pool forever.

### 3. Trade-offs

A pause that cannot stop settlement cannot stop a bug that drains funds *through*
settlement. Accepted deliberately: the alternative gives the pauser power over
claims. Containment for a settlement-path bug is the pilot exposure cap, not a
freeze.

### 4. Specification changes required

1. `paused` gates **only** propose/accept/fund/stake. Enumerated in source with
   this table as the rationale.
2. **Auto-expiry**: a pause lapses after `PAUSE_MAX_DURATION` (proposed 14 days)
   unless explicitly renewed. A lost or hostile key cannot pause forever.
3. `unstake` and `withdraw` are **never** pausable, in any state.
4. Pause emits an event with reason; unpause is a separate authority from pause
   (a guardian may pause; unpausing or renewal requires the governance role).
5. **Existing obligations under pause:** every live bond runs to its normal
   terminal state. Pause creates no new state and cancels nothing.

### 5. Tests

- Each row of the table above: paused state permits or rejects exactly as listed.
- A bond bound before a pause settles normally during it.
- Pause auto-expires; new exposure resumes without intervention.
- Pause key cannot move funds, change a verdict, or block an exit.
- Renewal requires the second authority.

### 6. Founder approval required

- **Who holds pause**, and who holds unpause/renew — must be different.
- `PAUSE_MAX_DURATION` (proposed 14 days).

---

## Consolidated founder decisions

| # | Decision | Recommendation | Blocks |
|---|---|---|---|
| F1 | Who controls `POOL_BACKED` admission | Not a single `owner` key; reconcile with D6 | M1 |
| F2 | Exposure caps per counterparty / per pair | 10% / 15% of pool | M1 |
| F3 | Ship open `COLLATERAL_ONLY` tier at launch | Yes — no governance dependency, provably safe | M1 |
| F4 | Minimum initial stake | Non-zero, inflation-attack floor | M1 |
| F5 | Wiped pool auto-resets | Yes | M1 |
| F6 | `INDETERMINATE` collateral split | 50/50 obligor/principal | M4 |
| F7 | Appeal window: flat 72h or scaled | Scaled, `clamp(duration, 6h, 72h)` | M4 |
| F8 | Appeal bond size | 10% of face | M4 |
| F9 | Pause authority split and max duration | Separate pause/unpause roles; 14 days | M1 |
| F10 | Fallback positioning if M1.8 is negative | Pricing/adjudication instrument, stated plainly | M1 |

F1, F3 and F7 are the three where the recommendation differs materially from the
decision as written.
