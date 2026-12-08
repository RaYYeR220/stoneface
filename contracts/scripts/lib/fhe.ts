// Encryption and public decryption against a live FHEVM network (Sepolia) for scripts.
import { createPublicClient, http, type Hex } from "viem";
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { sepolia } from "@fhevm/sdk/chains";

export type LiveFhe = Awaited<ReturnType<typeof liveFhe>>;

export async function liveFhe(rpcUrl: string) {
  setFhevmRuntimeConfig({ singleThread: true });
  await initFhevmRuntime();
  const publicClient = createPublicClient({ transport: http(rpcUrl) });
  const client = createFhevmClient({ publicClient, chain: sepolia });

  async function encryptUint64(value: bigint, contractAddress: Hex, userAddress: Hex) {
    const r = await client.encryptValues({ values: [{ type: "euint64", value }], contractAddress, userAddress });
    return { handle: r.encryptedValues[0] as Hex, inputProof: r.inputProof as Hex };
  }

  /** Public decryption with the network's signatures. Retries while the relayer catches up. */
  async function prove(handles: readonly Hex[], attempts = 30) {
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const r = await client.decryptPublicValuesWithSignatures({ encryptedValues: [...handles] });
        return {
          values: r.clearValues as readonly unknown[],
          cleartexts: r.checkSignaturesArgs.abiEncodedCleartexts as Hex,
          proof: r.checkSignaturesArgs.decryptionProof as Hex,
        };
      } catch (e) {
        last = e;
        await new Promise((res) => setTimeout(res, 2500));
      }
    }
    throw new Error(`decryption did not complete: ${String(last).slice(0, 200)}`);
  }

  return { client, encryptUint64, prove };
}
