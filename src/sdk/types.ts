/**
 * GenBonds v4 SDK types.
 *
 * Everything here describes the *collateral-only* v4.0 contract
 * (contracts/GenBondsV4.py). Money is bigint wei, rates are integer bps,
 * timestamps are UNIX seconds as number. Nothing is hidden behind a service:
 * every method maps to one contract call, and `Transport` is the only seam.
 */

export type Wei = bigint;

/** Mirrors the contract's numeric state constants. */
export const BondStates = {
  PROPOSED: 0,
  ACCEPTED: 1,
  ACTIVE: 2,
  PROVISIONAL: 3,
  APPEALED: 4,
  HONORED: 5,
  BREACHED: 6,
  VOID: 7,
  CANCELLED: 8,
} as const;
export type BondStateCode = (typeof BondStates)[keyof typeof BondStates];
export type BondStateName = keyof typeof BondStates;

export const STATE_NAMES: BondStateName[] = [
  "PROPOSED", "ACCEPTED", "ACTIVE", "PROVISIONAL", "APPEALED",
  "HONORED", "BREACHED", "VOID", "CANCELLED",
];

export const FINAL_STATES: ReadonlySet<BondStateName> = new Set<BondStateName>([
  "HONORED", "BREACHED", "VOID", "CANCELLED",
]);

export type Verdict = "none" | "honored" | "breached" | "void";
export const VERDICTS: Verdict[] = ["none", "honored", "breached", "void"];

export interface TaskSpec {
  /** Caller's own reference, 1..64 chars. Part of the signed terms. */
  taskRef: string;
  /** Machine-checkable acceptance criteria, 40..2000 chars. Immutable once proposed. */
  criteria: string;
  faceValue: Wei;
  /** Absolute UNIX seconds, 2 hours to 30 days from the chain clock. */
  deadline: number;
}

export interface QuoteInput {
  agent: string;
  faceValue: Wei;
  durationHours: number;
  /** Difficulty multiplier in hundredths (100 = 1.00x). Advisory only: the contract re-derives it by consensus at proposal. */
  riskMult?: number;
}

export interface Quote {
  lossRateBps: number;
  durationLoadBps: number;
  riskMult: number;
  premiumBps: number;
  premium: Wei;
  /** Always 10_000 in v4.0 (fully collateralised). */
  collateralBps: number;
  collateral: Wei;
  declinable: boolean;
  bindable: boolean;
  poolBackedEnabled: boolean;
  /** Where the number came from. */
  source: "contract" | "local-mirror";
}

export interface Bond {
  id: number;
  taskRef: string;
  principal: string;
  agent: string;
  faceValue: Wei;
  collateral: Wei;
  premium: Wei;
  premiumBps: number;
  lossRateBps: number;
  riskMult: number;
  deadline: number;
  state: BondStateName;
  accepted: boolean;
  criteria: string;
  artifactUrl: string;
  evidenceHash: string;
  submittedAt: number;
  attempts: number;
  verdict: Verdict;
  cause: string;
  note: string;
  verdictAt: number;
  appealWindowEnds: number;
  finalAt: number;
}

export interface Accounting {
  lockedCollateral: Wei;
  unearnedPremium: Wei;
  claimableTotal: Wei;
  premiumsEarned: Wei;
  withdrawnTotal: Wei;
  liabilities: Wei;
  balance: Wei;
  /** balance - liabilities. Non-zero only after a bounced transfer. */
  residue: Wei;
}

export interface ContractStatus {
  version: string;
  paused: boolean;
  resumeRequested: boolean;
  resumeAfter: number;
  poolBackedEnabled: boolean;
  trustedEvidenceHost: string;
  totalBonds: number;
}

export interface TxResult<T = unknown> {
  /** Transaction hash when the transport has one. */
  hash?: string;
  /** Decoded return value. */
  value: T;
}

export interface WriteOptions {
  value?: Wei;
}

/**
 * The only seam between the SDK and a chain. Implementations MUST throw a
 * `TransportError` carrying the contract's revert message when a call reverts,
 * and MUST NOT report success for a transaction that finalised with an error.
 */
export interface Transport {
  read(method: string, args: unknown[]): Promise<string>;
  write(method: string, args: unknown[], opts?: WriteOptions): Promise<TxResult<unknown>>;
  /** Address of the signing account, if any. */
  readonly account: string | null;
}

export class TransportError extends Error {
  readonly revert: string;
  constructor(revert: string) {
    super(revert);
    this.name = "TransportError";
    this.revert = revert;
  }
}
