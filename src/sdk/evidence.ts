/**
 * Evidence commitments. The contract's hash covers the UTF-8 text that
 * `web.render(url, mode="text")` returns for the artifact URL. For a static
 * text/JSON file that is the body; for HTML it may differ (see
 * docs/V4_TECHNICAL_SPEC.md, "Evidence hashing — unverified on live runtime").
 * Serve evidence as plain text or JSON.
 */

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface EvidenceCommitment {
  url: string;
  sha256: string;
}

export async function commitEvidence(url: string, text: string): Promise<EvidenceCommitment> {
  return { url, sha256: await sha256Hex(text) };
}

/** Client-side mirror of the contract's origin rule, to fail before spending a transaction. */
export function originAdmits(host: string, url: string): boolean {
  const prefix = host.replace(/\/+$/, "") + "/";
  if (!url.startsWith(prefix)) return false;
  const rest = url.slice(prefix.length);
  if ((rest.split("/", 1)[0] ?? "").includes("@")) return false;
  if (/[\\\s]/.test(url) || rest.includes("..")) return false;
  return url.length <= 512;
}
