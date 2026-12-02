# GenBonds v3 → v4 migration plan

Principle: v3 is frozen and its deployment and evidence stay untouched. v4 is a **new contract at a new address**; nothing is upgraded in place.

1. **Preserve.** Baseline commit `47e7028`; `contracts/GenBonds.py` changed only by moving the version comment under the runtime line (so the line-1 hazard check passes). Existing screenshots in `docs/screenshots/baseline/`.
2. **No state migration.** v3 records (bonds, agent track records) are not imported: v3 bonds were pool-backed with the accounting defects V3-03/04/05, and carrying them would break the v4 conservation invariant. Historical v3 evidence remains readable at its original address.
3. **Agent record continuity (optional, needs founder decision).** Starting v4 agents from the prior prior (v3 constants) is the default. Importing v3 records would require an attested snapshot; not implemented.
4. **Frontend.** `src/main.ts` serves both: the v3 simulation view is retained under "Underwrite" (labelled disabled in v4.0); v4 views use the SDK. The SDK transport is fixture-based by default; `GenLayerTransport` is written but unverified.
5. **Deploy sequence (requires explicit authorisation — not done):** run `npm test`; deploy `GenBondsV4.py` to a test network only; verify `version()`, constructor values (guardian ≠ owner, trusted host) via views; exercise a full lifecycle with test assets; only then point the SDK at the address.
6. **Rollback.** Pause (guardian or owner), withdrawals remain open; frontend reverts to fixture or v3 by config. No funds-bearing migration exists to reverse.
7. **Real funds:** disabled by policy (D14) until security review, settlement verification and legal clearance.
