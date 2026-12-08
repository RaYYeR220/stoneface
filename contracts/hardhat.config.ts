import fhevmPlugin from "@fhevm/hardhat-plugin-v3";
import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  solidity: {
    compilers: [
      { version: "0.8.27", settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 }, viaIR: true } },
    ],
    overrides: {
      // The table contract sits near the 24 KB code limit; optimise it for size.
      "contracts/StonefaceTables.sol": {
        version: "0.8.27",
        settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 1 }, viaIR: true },
      },
    },
  },
  networks: {
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      chainId: 11155111,
      url: configVariable("SEPOLIA_RPC_URL"),
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")],
    },
  },
  verify: { etherscan: { apiKey: configVariable("ETHERSCAN_API_KEY") }, blockscout: { enabled: false } },
});
