"use client";
import { ZamaSDK, cleartext } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import { hardhat, sepolia } from "@zama-fhe/sdk/chains";
import { publicClient, type SessionWallet } from "./clients";
import { NETWORK, RPC_URL } from "./network";

/**
 * `hardhat node` with the Hardhat 3 FHEVM plugin runs a newer cleartext stack than the SDK's
 * hardhat preset describes; these are the EIP-712 domains its verifiers actually use.
 */
const LOCAL_DOMAINS = {
  gatewayChainId: 100733346448153,
  verifyingContractAddressInputVerification: "0x6189F6c0c3E40B4a3c72ec86262295D78d845297",
  verifyingContractAddressDecryption: "0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721",
} as const;

/** One SDK instance per session key: it encrypts buy-ins, decrypts your own cards and fetches proofs. */
export function createZamaSdk(wallet: SessionWallet): ZamaSDK {
  const config =
    NETWORK === "sepolia"
      ? createConfig({
          chains: [{ ...sepolia, network: RPC_URL }],
          publicClient,
          walletClient: wallet,
          relayers: { [sepolia.id]: web() },
        })
      : createConfig({
          chains: [{ ...hardhat, network: RPC_URL, ...LOCAL_DOMAINS }],
          publicClient,
          walletClient: wallet,
          relayers: { [hardhat.id]: cleartext() },
        });
  return new ZamaSDK(config);
}
