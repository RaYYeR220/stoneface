// Deploys Stoneface to Sepolia against the network's cUSDT test token and writes
// deployments/sepolia.json. Run scripts/setup.ts next to fund the house and open tables.
import { mkdirSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { fees } from "./lib/fees.ts";

const USDT = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";
const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";

const conn = await network.create();
const { viem } = conn;
const pc = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const me = deployer.account.address;
console.log("deployer", me, "balance", await pc.getBalance({ address: me }));

const deck = await viem.deployContract("DeckLib", [], { ...(await fees(pc)) });
const evalLib = await viem.deployContract("HandEval", [], { ...(await fees(pc)) });
const bot = await viem.deployContract("BotBrain", [], { libraries: { HandEval: evalLib.address }, ...(await fees(pc)) });
const rules = await viem.deployContract("RulesLib", [], { ...(await fees(pc)) });
const crypto = await viem.deployContract("HandCrypto", [], {
  libraries: { DeckLib: deck.address, HandEval: evalLib.address, BotBrain: bot.address },
  ...(await fees(pc)),
});
const tables = await viem.deployContract("StonefaceTables", [CUSDT, me], {
  libraries: { DeckLib: deck.address, RulesLib: rules.address, HandCrypto: crypto.address },
  ...(await fees(pc)),
});
const cashier = await viem.deployContract("Cashier", [USDT, CUSDT], { ...(await fees(pc)) });
console.log("StonefaceTables", tables.address, "Cashier", cashier.address);

// The house bankroll and the default tables are set up by scripts/setup.ts, which needs the
// network's relayer for the encrypted deposit.
mkdirSync("deployments", { recursive: true });
const out = {
  network: "sepolia",
  chainId: 11155111,
  deployedAt: new Date().toISOString(),
  deployer: me,
  tokens: { usdt: USDT, cusdt: CUSDT },
  contracts: {
    StonefaceTables: tables.address,
    Cashier: cashier.address,
    DeckLib: deck.address,
    HandEval: evalLib.address,
    BotBrain: bot.address,
    RulesLib: rules.address,
    HandCrypto: crypto.address,
  },
  startBlock: Number((await pc.getBlockNumber()) - 200n),
};
writeFileSync("deployments/sepolia.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
