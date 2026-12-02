# SDK architecture (v4.0)

`src/sdk/` — TypeScript, no framework, no server. **Implemented and tested against the v4 contract source on the stub runtime** (`tests/sdk.test.ts` ↔ `tests/sdk_bridge.py`). **Not tested against any live network.**

```
GenBondsClient ──▶ Transport (interface) ──▶ GenLayerTransport (genlayer-js)   [unverified on a v4 deployment]
                                         └─▶ test Bridge (python harness)       [tested]
```

There is no intermediary service: the client reads terms from the chain, checks them locally, signs as the caller, and the contract enforces the rules. Nothing can substitute a financial decision silently.

## Implemented methods (all exist and are tested)

| Method | Contract call | Notes |
| --- | --- | --- |
| `status()` | `status` | Fails if `version` ≠ `SUPPORTED_CONTRACT_VERSION`. A label, not proof of bytecode. |
| `getQuote(q)` / `localQuote(q, loss)` | `quote` | Contract quote is authoritative; local mirror is for sliders. Tested equal. |
| `proposeBond({task, agent})` | `propose` | Principal = signer. Premium is fixed by contract consensus scoring. Falls back to a book lookup if the transport cannot decode return values. |
| `acceptBond(id, expect)` | `accept` | **Requires** an expectation (principal, task ref, criteria, face, deadline, max premium). Refuses before signing on any difference, or if collateral ≠ 100%. Idempotent. |
| `fundBond(id)` | `fund` (payable) | Sends exactly face + premium. Idempotent; reconciles state after an ambiguous failure. |
| `submitEvidence({bondId,url,text})` | `submit_evidence` | Local origin check + SHA-256 commitment; replay-safe; substitution refused. |
| `requestVerdict(id)` / `appeal(id)` / `finalize(id)` | same names | |
| `settlement(id)` | reads | States `credited` (contract obligation) — never "received". |
| `withdraw(amount)` / `recreditBounced(wid)` | same names | |
| `getBond`, `getTerms`, `book`, `claimable`, `priceOfTrust`, `accounting` | views | |
| `waitFor(id, predicate)` | polling | Injected sleeper. |

## Error handling

Reverts map to stable codes (`GenBondsError.code`): `PAUSED, NOT_PARTY, TERMS_MISMATCH, WRONG_STATE, WRONG_VALUE, INVALID_INPUT, DECLINED, EVIDENCE_REJECTED, WINDOW, INSUFFICIENT_CLAIMABLE, UNKNOWN_BOND, NO_SIGNER, CONTRACT_REVERT`. Unknown reverts keep the raw message. A transport must never report success for a transaction that finalised with an error (`GenLayerTransport` checks status **and** execution result).

## Authentication and identity

Authentication is the chain's transaction signature, surfaced to the contract as `sender_address`. The agent is *named* in the terms; the beneficiary of a breach is the principal named in the terms; neither can be substituted. Relayed off-chain signatures (EIP-712-style) are **not implemented** — signature primitives on the target runtime are unverified.

## Retry safety / idempotency

Reads are idempotent. Writes check on-chain state first and return the existing result if the step already happened. Contract-level one-way state machine makes blind replays revert rather than double-act.

## Proposed, not implemented (do not document as callable)

Event indexing, relayed signed acceptance, fee estimation helper, pool-backed bonds / underwriting (`stake`, shares), multi-network config registry, external agent-platform adapters.

## Environments

`mode: "fixture"` (simulator, labelled), `"stub-runtime"` (tests only), `"testnet"` (genlayer-js, unverified for v4). There is no mainnet / real-funds mode.
