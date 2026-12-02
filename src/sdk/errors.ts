/**
 * Stable error codes for contract reverts, so integrators branch on `code`,
 * never on message text. Unknown reverts surface as `CONTRACT_REVERT` with the
 * raw message preserved; nothing is swallowed.
 */
import { TransportError } from "./types.ts";

export type ErrorCode =
  | "PAUSED"
  | "NOT_PARTY"
  | "TERMS_MISMATCH"
  | "WRONG_STATE"
  | "WRONG_VALUE"
  | "INVALID_INPUT"
  | "DECLINED"
  | "EVIDENCE_REJECTED"
  | "WINDOW"
  | "INSUFFICIENT_CLAIMABLE"
  | "UNKNOWN_BOND"
  | "NO_SIGNER"
  | "NOT_FINAL"
  | "CONTRACT_REVERT";

export class GenBondsError extends Error {
  readonly code: ErrorCode;
  readonly revert: string | null;
  constructor(code: ErrorCode, message: string, revert: string | null = null) {
    super(message);
    this.name = "GenBondsError";
    this.code = code;
    this.revert = revert;
  }
}

/** Ordered: first match wins. Keys are substrings of contract revert messages. */
const MAP: Array<[string, ErrorCode]> = [
  ["paused", "PAUSED"],
  ["unknown bond", "UNKNOWN_BOND"],
  ["terms differ", "TERMS_MISMATCH"],
  ["exactly", "WRONG_VALUE"],
  ["only the named agent", "NOT_PARTY"],
  ["only a party", "NOT_PARTY"],
  ["only the agent", "NOT_PARTY"],
  ["only guardian", "NOT_PARTY"],
  ["only owner", "NOT_PARTY"],
  ["only the recipient", "NOT_PARTY"],
  ["trusted origin", "EVIDENCE_REJECTED"],
  ["sha256", "EVIDENCE_REJECTED"],
  ["evidence is already committed", "EVIDENCE_REJECTED"],
  ["declined", "DECLINED"],
  ["window", "WINDOW"],
  ["delay has not elapsed", "WINDOW"],
  ["deadline has not passed", "WINDOW"],
  ["too close to the deadline", "WINDOW"],
  ["exceeds claimable", "INSUFFICIENT_CLAIMABLE"],
  ["not open", "WRONG_STATE"],
  ["not accepted", "WRONG_STATE"],
  ["not active", "WRONG_STATE"],
  ["no provisional", "WRONG_STATE"],
  ["not awaiting", "WRONG_STATE"],
  ["already", "WRONG_STATE"],
  ["must", "INVALID_INPUT"],
  ["below minimum", "INVALID_INPUT"],
  ["criteria", "INVALID_INPUT"],
  ["different accounts", "INVALID_INPUT"],
];

export function mapRevert(err: unknown): GenBondsError {
  if (err instanceof GenBondsError) return err;
  const text = err instanceof TransportError ? err.revert : String((err as any)?.message ?? err);
  const lower = text.toLowerCase();
  for (const [needle, code] of MAP) {
    if (lower.includes(needle)) return new GenBondsError(code, text, text);
  }
  return new GenBondsError("CONTRACT_REVERT", text, text);
}
