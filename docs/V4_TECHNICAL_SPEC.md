# GenBonds v4 — technical specification

Scope: `contracts/GenBondsV4.py` (`VERSION = "genbonds-v4.0.0-collateral-only"`). Decisions referenced as D1–D14 live in `V4_ARCHITECTURE_DECISION_REVIEW.md`. Everything here is verified against an **in-memory stub runtime only**; see "Unverified runtime assumptions".

## State machine

`PROPOSED(0) → ACCEPTED(1) → ACTIVE(2) → PROVISIONAL(3) → HONORED(5) | BREACHED(6) | VOID(7)`; `PROVISIONAL → APPEALED(4) → final`; `PROPOSED/ACCEPTED → CANCELLED(8)`.

| Method | Caller | Effect |
| --- | --- | --- |
| `propose` | principal | stores canonical terms, prices via v3 core |
| `accept` | obligor (and principal) | each party submits byte-identical canonical terms |
| `cancel` | either party, before ACTIVE | refunds anything funded |
| `fund` (payable) | obligor | exact `face + premium` required; locks collateral → ACTIVE |
| `submit_evidence` | obligor | URL under trusted host prefix + sha256 commitment |
| `request_verdict` | either | runs adjudication → PROVISIONAL |
| `appeal` | either party, once, within 24 h | fresh adjudication, final |
| `finalize` | anyone, after window | settles into `claimable` |
| `withdraw` / `recredit_bounced` | claimant | pull payment; bounce re-credit only against measured excess |
| `pause`, `request_resume`, `confirm_resume`, `cancel_resume` | guardian/owner | two-key delayed resume |

## Accounting

Conservation invariant, asserted in tests and fuzzed (60 trials): `balance = locked + unearned + claimable + residue`.
Settlement: HONORED → collateral returns to obligor, premium earned. BREACHED → face to principal from the obligor's own collateral, premium earned. VOID → full refund. Settlement is a one-way state change before any credit (no double counting).

## Pricing

The v3 pricing core (loss rate, loads, collateral, premium) is preserved; an AST comparison test proves the functions are byte-identical and TS parity vectors (50) still pass. Collateral-only premium comes out at roughly 11–15% of face with current loads — a **founder decision** (see Handover).

## Gated design (not coded)

Pool-backed issuance is compiled out (`POOL_BACKED_ENABLED = False`). D2 (pro-rata shares, epoch withdrawal queue) and D3 (pro-rata insolvency recovery) are design only and need a new contract version plus review.

## Unverified runtime assumptions

None of these could be exercised: no egress to Studio/GenLayer docs.
- TreeMap flat-primitive storage behaviour at scale; `u256` handling.
- `gl.message.sender_address`, `gl.message.value` semantics for payable calls.
- `gl.vm.run_nondet` + `gl.eq_principle.prompt_comparative` consensus on adjudication and difficulty assessment (difficulty is quantised to a step; stub tests show this is necessary but not sufficient).
- `hashlib` inside a non-deterministic block; `gl.nondet.web.render` text stability for the sha256 comparison (D10).
- `gl.get_contract_at(addr).emit_transfer(value=...)` fire-and-forget semantics (D13).
- Consensus-clock timestamps for appeal windows.
- Off-chain signature verification (D12) — intentionally not used.
