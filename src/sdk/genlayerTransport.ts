/**
 * Transport over genlayer-js. STATUS: written against the same call shapes
 * src/core/live.ts uses on Studio; NOT exercised against a v4 deployment (none
 * exists, and this environment has no network path to Studio). Treat every
 * assumption below as unverified until a v4 contract is deployed on a test
 * network and tests/e2e-testnet is run.
 */
import { TransportError, type Transport, type TxResult, type WriteOptions } from "./types.ts";

function succeeded(receipt: any): boolean {
  if (typeof receipt?.isSuccessful === "boolean") return receipt.isSuccessful;
  const status = String(receipt?.status ?? "").toUpperCase();
  const exec = String(receipt?.executionResult ?? receipt?.execution_result ?? "").toUpperCase();
  return (status === "ACCEPTED" || status === "FINALIZED") && (exec === "" || exec === "FINISHED_WITH_RETURN");
}

export class GenLayerTransport implements Transport {
  readonly account: string | null;
  #client: any;
  #address: string;

  constructor(client: any, contractAddress: string, account: string | null) {
    this.#client = client;
    this.#address = contractAddress;
    this.account = account;
  }

  async read(method: string, args: unknown[]): Promise<string> {
    try {
      const raw = await this.#client.readContract({ address: this.#address, functionName: method, args });
      return typeof raw === "string" ? raw : JSON.stringify(raw);
    } catch (e) {
      throw new TransportError(String((e as any)?.message ?? e));
    }
  }

  async write(method: string, args: unknown[], opts: WriteOptions = {}): Promise<TxResult<unknown>> {
    let hash: string;
    try {
      hash = await this.#client.writeContract({
        address: this.#address,
        functionName: method,
        args,
        value: opts.value ?? 0n,
      });
    } catch (e) {
      throw new TransportError(String((e as any)?.message ?? e));
    }
    const receipt = await this.#client.waitForTransactionReceipt({ hash, status: "FINALIZED" });
    // A reverted transaction still finalises: require status AND execution result.
    if (!succeeded(receipt)) {
      const reason = receipt?.result?.error ?? receipt?.error ?? `${method} finalized without success`;
      throw new TransportError(String(reason));
    }
    // Return-value decoding differs across SDK versions; undefined makes the client fall back to reads.
    return { hash, value: receipt?.result?.returnValue ?? receipt?.returnValue };
  }
}
