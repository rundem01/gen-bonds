/** Shared view helpers. Everything user- or chain-supplied goes through esc(). */
import { eth, addr as shortAddr } from "../core/format.ts";
import type { Bond, BondStateName } from "../sdk/index.ts";

export function esc(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Test-unit money. The fixture holds no value; the unit says so. */
export const money = (wei: bigint, dp = 3) => `${eth(wei, dp)} test-ETH`;
export const moneyBare = (wei: bigint, dp = 3) => eth(wei, dp);

export const bps = (v: number) => `${(v / 100).toFixed(2)}%`;

export const STATE_LABEL: Record<BondStateName, string> = {
  PROPOSED: "proposed", ACCEPTED: "accepted", ACTIVE: "active", PROVISIONAL: "provisional",
  APPEALED: "under appeal", HONORED: "honoured", BREACHED: "breached", VOID: "void", CANCELLED: "cancelled",
};
export const STATE_TONE: Record<BondStateName, string> = {
  PROPOSED: "quiet", ACCEPTED: "quiet", ACTIVE: "live", PROVISIONAL: "live", APPEALED: "live",
  HONORED: "clean", BREACHED: "claim", VOID: "quiet", CANCELLED: "quiet",
};

export const stateChip = (s: BondStateName) =>
  `<span class="chip4 chip4--${STATE_TONE[s]}" data-state="${s}">${STATE_LABEL[s]}</span>`;

export function when(unix: number, nowUnix: number): string {
  if (!unix) return "—";
  const d = new Date(unix * 1000);
  const abs = d.toISOString().replace("T", " ").slice(0, 16) + "Z";
  const delta = unix - nowUnix;
  const a = Math.abs(delta);
  const rel = a < 3600 ? `${Math.max(1, Math.round(a / 60))}m` : a < 86400 ? `${Math.round(a / 3600)}h` : `${Math.round(a / 86400)}d`;
  return `<time datetime="${d.toISOString()}" title="${abs}">${delta >= 0 ? "in " + rel : rel + " ago"}</time>`;
}

export const who = (labels: Map<string, string>, a: string) => {
  const l = labels.get(a.toLowerCase());
  return l ? `<span class="who" title="${esc(a)}">${esc(l)}</span>` : `<span class="who who--raw">${esc(shortAddr(a))}</span>`;
};

export const sortBonds = (b: Bond[]) => [...b].sort((x, y) => y.id - x.id);
