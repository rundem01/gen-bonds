# V4 architecture decision review

Status legend: **APPROVED** (explicit founder approval on record) · **PROPOSED** (implemented as a safe default that can be changed, *awaiting founder approval*) · **GATED** (designed, deliberately not enabled) · **BLOCKED** (needs runtime capability that is unverified).

No decision below is marked APPROVED: no founder approval exists in this session's record. The v4 contract therefore ships only the conservative option of each decision, and nothing is deployed or funded.

## Decisions

| ID | Decision | Status | Rationale / v4 behaviour |
| --- | --- | --- | --- |
| D1 | **First pilot is fully collateralised.** Obligor locks 100% of face value; no underwriter risk. Pool-backed issuance is compiled out (`POOL_BACKED_ENABLED = False`, a constant, not an owner switch). | PROPOSED | Eliminates V3-03/04/05 for the pilot. Enabling pool risk requires a new contract version after D2/D3 are implemented and reviewed. |
| D2 | **Pool accounting (designed, GATED):** pro-rata shares, `share_price = assets / shares`, losses reduce assets so every underwriter bears them pro rata; withdrawals only from unreserved assets via a per-epoch queue; premiums accrue into assets as they are earned. | GATED | Fixes V3-04/05 in design. Not coded in v4.0. |
| D3 | **Insolvency recovery (GATED):** if claims exceed assets, claims are paid pro rata from remaining assets in the epoch, shortfall recorded as an unsecured claim; no new issuance until assets ≥ reserved exposure. | GATED | Epoch snapshots prevent run-on-the-pool ordering effects. |
| D4 | **Premium categories.** Obligor pays premium at funding. *Unearned* until final. HONORED or BREACHED → *earned* (paid to treasury). VOID → *refunded in full*. | PROPOSED | In collateral-only mode the premium is the price of adjudication and of the public record, not insurance. Founder must confirm this is the intended meaning of "premium" for the pilot. |
| D5 | **No double counting of claims.** A breach credits `face` to the principal once, from the obligor's own locked collateral; the claimable ledger is the only place value waits; settlement is one-way state change before any credit. | PROPOSED | Tested: conservation invariant + double-finalize attempts. |
| D6 | **Dynamic exposure.** `agent_live_exposure` tracks active face per agent; record decays on settlement only (v3 semantics unchanged). | PROPOSED | Pricing semantics preserved; no protocol change to the actuarial model. |
| D7 | **Collusion between distinct addresses cannot be prevented on-chain.** v4 raises its cost (premium is non-refundable on HONORED/BREACHED; principal ≠ agent; `distinct_principals` per agent is published) and does **not** change record weighting. A pair-weighting rule (e.g. 1/4 weight after the 3rd settled bond between the same pair) is **proposed but not implemented**. | PROPOSED | Changing record weighting alters pricing semantics; needs explicit approval. |
| D8 | **Indeterminate outcomes are cause-specific.** `evidence_unavailable`, `criteria_unverifiable`, `adjudicator_error` → retry up to 2 attempts, then provisional **VOID** (full refund, no record change, appealable). `evidence_integrity` (hash mismatch) → provisional **BREACHED** (appealable). | PROPOSED | Pure VOID on mismatch would give agents a free option to swap content; pure BREACH on unavailability would punish outages. |
| D9 | **Provisional verdicts, one appeal.** Verdict → 24 h appeal window → `finalize()` by anyone. Either party may appeal once; the appeal runs a fresh adjudication that is final. No owner override of outcomes exists. | PROPOSED | Bounded. Appeal re-run is the same validator mechanism (no stronger jury yet). A larger-jury appeal needs a GenLayer capability not verified here. |
| D10 | **Evidence integrity.** Agent commits `sha256` of the artifact text at submission; origin must be under the trusted host path prefix (`host + "/"`, no userinfo/backslash); validators compare the hash deterministically *before* any LLM call; the LLM only judges criteria satisfaction, with the artifact delimited as untrusted data. | PROPOSED / BLOCKED (hash of `web.render` text needs live verification) | `hashlib` inside a non-deterministic block is unverified on the target runtime. |
| D11 | **Emergency pause with reviewed resumption.** Guardian *or* owner can pause instantly. Resumption: owner `request_resume(review_note)` → 24 h delay → guardian `confirm_resume()` (guardian ≠ owner enforced at deploy). Pause blocks new risk and adjudication; never blocks withdrawals, evidence or appeals. | PROPOSED | No automatic reopening; no single key can both pause and resume. |
| D12 | **Authenticated agreements without signature verification.** Terms are stored as one canonical JSON string; each party must itself call `accept(bond_id, terms)` with byte-identical terms. Authentication is the runtime's `sender_address`. Off-chain signed (EIP-712-style) acceptance is **BLOCKED**: signature verification primitives on the target runtime are unverified. | PROPOSED / BLOCKED (relayed signatures only) | Stronger than a hash compare: equality of the whole string, no hash function needed on-chain. |
| D13 | **Settlement = pull payments.** Finalization credits an internal `claimable` ledger; `withdraw()` debits first, then `emit_transfer`. Because `emit_transfer` is fire-and-forget, a bounced transfer can be re-credited only against *measured excess balance* (`balance − liabilities`), once per withdrawal id. | PROPOSED / BLOCKED (native transfer semantics unverified on target runtime; skill reference only) | Compensation is never reported as *paid* until a withdrawal record exists; the SDK/UI reports "claimable" vs "withdrawn" and never "received". |
| D14 | **Real funds.** Disabled by policy. v4 is for non-commercial test networks and test assets until security review, settlement verification and legal clearance. | APPROVED-BY-BRIEF | Stated in the engineering brief. |

## State machine (v4.0, collateral-only)

```
PROPOSED ──accept(agent)──▶ ACCEPTED ──fund(agent, face+premium)──▶ ACTIVE
   │  │                        │                                      │
   └──┴──cancel───────▶ CANCELLED                      submit_evidence │ (or deadline passes)
                                                                      ▼
                         request_verdict ◀────────────────── EVIDENCE / ACTIVE(late)
                                │ verdict (or indeterminate retry ≤2)
                                ▼
                          PROVISIONAL ──appeal──▶ APPEALED ──request_verdict──▶ FINAL*
                                │ window elapsed
                                └──finalize──▶ FINAL*
FINAL* = HONORED | BREACHED | VOID      (terminal; payouts credited exactly once)
```

## Accounting categories

`locked_collateral` (obligor, until final) · `unearned_premium` (until final) · `claimable[addr]` (credited at final, drained by `withdraw`) · `premiums_earned` (statistic) · `withdrawn_total` (statistic).
**Invariant:** `balance = locked_collateral + unearned_premium + claimable_total + unreconciled_residue`, residue ≥ 0 and non-zero only after a bounced transfer.

## Security invariants (each has a test)

1. Conservation: Σ in = Σ out + liabilities, across fuzzed lifecycles.
2. A bond reaches a terminal state once; payouts credited once.
3. Only principal/agent named in the agreed terms can ever receive that bond's payouts.
4. Terms are immutable after proposal; acceptance requires byte-equal terms.
5. No function lets any key choose an outcome.
6. Withdrawals are never blocked by pause.
7. Premium ≤ collateral for every quotable multiplier (collateral = 100%).

## Items needing founder approval before they become policy

D1 (collateral-only pilot), D4 (premium meaning), D7 (pair weighting), D8 (VOID/BREACH mapping), D9 (24 h window, single appeal), D11 (24 h resume delay, two-key), and any enabling of D2/D3.
