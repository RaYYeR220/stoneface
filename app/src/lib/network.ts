import { hardhat, sepolia } from "viem/chains";
import { deployments } from "@/generated/deployments";
import type { Address } from "viem";

export type NetworkName = "sepolia" | "localhost";

export const NETWORK: NetworkName = process.env.NEXT_PUBLIC_STONEFACE_NETWORK === "localhost" ? "localhost" : "sepolia";
export const deployment = deployments[NETWORK];
export const chain = NETWORK === "sepolia" ? sepolia : hardhat;
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ?? (NETWORK === "sepolia" ? "https://ethereum-sepolia-rpc.publicnode.com" : "http://127.0.0.1:8545");
export const EXPLORER = NETWORK === "sepolia" ? "https://sepolia.etherscan.io" : "";

export const TABLES = deployment.contracts.StonefaceTables as Address;
export const CASHIER = deployment.contracts.Cashier as Address;
export const CUSDT = deployment.tokens.cusdt as Address;
export const START_BLOCK = BigInt(deployment.startBlock ?? 0);

/** Token base units per chip: 1 chip = 0.01 cUSDT. */
export const CHIP_UNIT = 10_000n;

export const txUrl = (hash: string) => (EXPLORER ? `${EXPLORER}/tx/${hash}` : "");
export const addressUrl = (a: string) => (EXPLORER ? `${EXPLORER}/address/${a}` : "");
