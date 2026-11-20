# GenBonds V4 — Technical Specification

Scope: the contract layer. Frontend, SDK and product surfaces are specified only
where they constrain the contract's interface.

Preserved from v3: the performance-bonding thesis, the actuarial core, the
decayed-reputation model, the pool/collateral split. This is an upgrade, not a
rewrite.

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
2. **Solvency invariant:** the contract's native balance must always cover
   `sum(ledger) + pool_capital`. Every accounting change in v4 is written to
   preserve it, and M1's test plan asserts it after every state transition.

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

### 1.3 The principal must be a counterparty, not a parameter (C1)

- `principal != obligor` enforced at bind.
- A bond cannot reach `BOUND` without the principal's acceptance (§2, §3).
- `_resolve` pays the principal from accounted sources only:
  `collateral` (seized) + `pool_exposure` (de-allocated), never a bare credit of
  `face` conjured at settlement time. The two are equal by construction
  (`face = collateral + pool_exposure`), so this changes no economics — it makes
  the source of every unit explicit and assertable.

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

```
                 propose()                accept()               fund()
   (none) ───────────────────▶ PROPOSED ───────────▶ ACCEPTED ───────────▶ BOUND
                                  │                     │                    │
                     cancel()     │        expire()     │       submit_delivery()
                                  ▼                     ▼                    ▼
                              CANCELLED             EXPIRED              DELIVERED
                                                                             │
                                                                      settle()
                                                 ┌───────────────────────────┼──────────────┐
                                                 ▼                           ▼              ▼
                                             HONORED                     BREACHED       DISPUTED
                                                                                            │
                                                                        appeal window + re-adjudication
                                                                                            │
                                                               ┌────────────────────────────┴────────┐
                                                               ▼                                     ▼
                                                           HONORED                               BREACHED
```

| State | Meaning | Who can move it | Capital effect |
|---|---|---|---|
| `PROPOSED` | One party has published terms | counterparty (accept), proposer (cancel) | none |
| `ACCEPTED` | Both parties bound to the same `terms_hash` | obligor (fund) | none |
| `BOUND` | Premium + collateral taken, pool capital allocated | obligor (deliver), anyone (settle after deadline) | allocated |
| `DELIVERED` | Artifact committed before deadline | anyone (settle) | allocated |
| `HONORED` | Criteria satisfied | terminal | released, collateral returned, premium earned |
| `BREACHED` | Criteria unmet or nothing delivered in time | terminal | collateral seized, exposure paid out |
| `DISPUTED` | Adjudication indeterminate | appeal process, bounded | allocated until resolved |
| `CANCELLED` | Withdrawn before acceptance | terminal | none |
| `EXPIRED` | Accepted but never funded before deadline | terminal | none |

`BOUND → settle()` with no delivery and a passed deadline resolves `BREACHED`,
as in v3. `DELIVERED` exists so that lateness is decided by the chain's own
record of *when the artifact arrived*, not by re-deriving it at settlement.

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
   changed after submission → `DISPUTED` with reason `EVIDENCE_MUTATED`. This is
   the check that stops an obligor swapping the artifact between delivery and
   adjudication.
2. Judge the (now hash-pinned) content against the stored criteria.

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

1. **Indeterminate verdict** → `DISPUTED`, `dispute_opened_at` stamped.
2. **Appeal window** (from `dispute_terms`, default 72 h): either party may
   submit corrected or additional evidence once.
3. **Re-adjudication** against the same criteria.
4. **Fallback** if still indeterminate: resolves `BREACHED` **against the
   obligor's collateral only** — the pool's exposure is released, not paid. The
   obligor chose the artifact, the format and the host; the burden of producing
   verifiable evidence is its own. Deterministic, published in advance, and it
   never leaves capital locked.
5. **No owner key in the path.** `resolve_dispute` as a unilateral owner power is
   removed. The end state the v3 docstring aspired to — a validator jury — is the
   right direction, but a *deterministic fallback* is what makes finality
   guaranteed rather than dependent on anyone showing up.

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
