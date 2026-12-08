// Deploys a complete local Stoneface (test tokens, contracts, house bankroll, default tables) to a
// running `hardhat node` with the cleartext FHEVM stack. Writes deployments/localhost.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { encodeAbiParameters } from "viem";

const CHIP_UNIT = 10_000n;
const GAS = 16_000_000n;
const { viem, fhevm } = await network.create();
const pc = await viem.getPublicClient();
const [house] = await viem.getWalletClients();
const me = house.account.address;

const usdt = await viem.deployContract("TestUSDT");
const cusdt = await viem.deployContract("TestConfidentialUSDT", [usdt.address]);
const deck = await viem.deployContract("DeckLib");
const evalLib = await viem.deployContract("HandEval");
const bot = await viem.deployContract("BotBrain", [], { libraries: { HandEval: evalLib.address } });
const rules = await viem.deployContract("RulesLib");
const crypto = await viem.deployContract("HandCrypto", [], {
  libraries: { DeckLib: deck.address, HandEval: evalLib.address, BotBrain: bot.address },
});
const tables = await viem.deployContract("StonefaceTables", [cusdt.address, me], {
  libraries: { DeckLib: deck.address, RulesLib: rules.address, HandCrypto: crypto.address },
});
const cashier = await viem.deployContract("Cashier", [usdt.address, cusdt.address]);

const houseChips = 20_000_000n;
const amount = houseChips * CHIP_UNIT;
await usdt.write.mint([me, amount]);
await usdt.write.approve([cusdt.address, amount]);
await cusdt.write.wrap([me, amount]);
const enc = await fhevm.helpers.encryptUint64({ value: amount, contractAddress: cusdt.address, userAddress: me });
await cusdt.write.confidentialTransferAndCall(
  [tables.address, enc.externalEuint64, enc.inputProof, encodeAbiParameters([{ type: "uint8" }, { type: "uint64" }], [2, houseChips])],
  { gas: GAS },
);
const [, ok] = await tables.read.houseDeposit();
const p = await fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [ok] });
await tables.write.confirmHouseDeposit([p.checkSignaturesArgs.abiEncodedCleartexts, p.checkSignaturesArgs.decryptionProof], { gas: GAS });

const zero = `0x${"00".repeat(32)}` as const;
const base = { smallBlind: 50, bigBlind: 100, minBuyIn: 2_000, maxBuyIn: 10_000, actionTimeout: 90, inviteHash: zero };
for (const [maxSeats, botSeats] of [[2, 1], [2, 1], [3, 2], [6, 5], [4, 0]]) {
  await tables.write.createTable([{ ...base, maxSeats, botSeats }], { gas: GAS });
}

const out = {
  network: "localhost",
  chainId: 31337,
  deployer: me,
  tokens: { usdt: usdt.address, cusdt: cusdt.address },
  contracts: {
    StonefaceTables: tables.address,
    Cashier: cashier.address,
    DeckLib: deck.address,
    HandEval: evalLib.address,
    BotBrain: bot.address,
    RulesLib: rules.address,
    HandCrypto: crypto.address,
  },
  startBlock: 0,
  tables: Number(await tables.read.tableCount()),
};
mkdirSync("deployments", { recursive: true });
writeFileSync("deployments/localhost.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2), "house", await tables.read.houseChips(), "block", await pc.getBlockNumber());
