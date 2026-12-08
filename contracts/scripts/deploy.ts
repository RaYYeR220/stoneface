// Deploys Stoneface to Sepolia against the network's cUSDT test token, funds the house bankroll
// for bot seats and opens the default tables. Writes deployments/<network>.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { encodeAbiParameters, parseAbi } from "viem";

const USDT = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";
const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";
const CHIP_UNIT = 10_000n;
const HOUSE_CHIPS = 20_000_000n; // 200,000 cUSDT
const GAS = 16_000_000n;

const conn = await network.create();
const { viem, fhevm } = conn;
const pc = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const me = deployer.account.address;
const wait = async (hash: `0x${string}`) => {
  const rc = await pc.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`tx failed ${hash}`);
  return rc;
};
console.log("deployer", me, "balance", await pc.getBalance({ address: me }));

const deck = await viem.deployContract("DeckLib");
const evalLib = await viem.deployContract("HandEval");
const bot = await viem.deployContract("BotBrain", [], { libraries: { HandEval: evalLib.address } });
const rules = await viem.deployContract("RulesLib");
const crypto = await viem.deployContract("HandCrypto", [], {
  libraries: { DeckLib: deck.address, HandEval: evalLib.address, BotBrain: bot.address },
});
const tables = await viem.deployContract("StonefaceTables", [CUSDT, me], {
  libraries: { DeckLib: deck.address, RulesLib: rules.address, HandCrypto: crypto.address },
});
const cashier = await viem.deployContract("Cashier", [USDT, CUSDT]);
console.log("StonefaceTables", tables.address, "Cashier", cashier.address);

// House bankroll: mint test USDT, wrap it, and send it in as an encrypted deposit.
const erc20 = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 value) returns (bool)",
]);
const wrapper = parseAbi([
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
]);
const amount = HOUSE_CHIPS * CHIP_UNIT;
await wait(await deployer.writeContract({ address: USDT, abi: erc20, functionName: "mint", args: [me, amount] }));
await wait(await deployer.writeContract({ address: USDT, abi: erc20, functionName: "approve", args: [CUSDT, 0n] }));
await wait(await deployer.writeContract({ address: USDT, abi: erc20, functionName: "approve", args: [CUSDT, amount] }));
await wait(await deployer.writeContract({ address: CUSDT, abi: wrapper, functionName: "wrap", args: [me, amount] }));
const enc = await fhevm.helpers.encryptUint64({ value: amount, contractAddress: CUSDT, userAddress: me });
const data = encodeAbiParameters([{ type: "uint8" }, { type: "uint64" }], [2, HOUSE_CHIPS]);
await wait(
  await deployer.writeContract({
    address: CUSDT,
    abi: wrapper,
    functionName: "confidentialTransferAndCall",
    args: [tables.address, enc.externalEuint64, enc.inputProof, data],
    gas: 3_000_000n,
  }),
);
const [, ok] = await tables.read.houseDeposit();
let proof;
for (let i = 0; i < 20; i++) {
  try {
    proof = await fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [ok] });
    break;
  } catch (e) {
    console.log("waiting for decryption", String(e).slice(0, 120));
    await new Promise((r) => setTimeout(r, 4000));
  }
}
if (!proof) throw new Error("house deposit could not be decrypted");
await wait(
  await tables.write.confirmHouseDeposit([proof.checkSignaturesArgs.abiEncodedCleartexts, proof.checkSignaturesArgs.decryptionProof], {
    gas: 1_000_000n,
  }),
);
console.log("house chips", await tables.read.houseChips());

// Default tables. Blinds 50/100 chips = 0.5/1 cUSDT.
const zero = `0x${"00".repeat(32)}` as const;
const base = { smallBlind: 50, bigBlind: 100, minBuyIn: 2_000, maxBuyIn: 10_000, actionTimeout: 90, inviteHash: zero };
const layouts = [
  { maxSeats: 2, botSeats: 1 },
  { maxSeats: 2, botSeats: 1 },
  { maxSeats: 2, botSeats: 1 },
  { maxSeats: 2, botSeats: 1 },
  { maxSeats: 3, botSeats: 2 },
  { maxSeats: 3, botSeats: 2 },
  { maxSeats: 6, botSeats: 5 },
  { maxSeats: 4, botSeats: 0 },
];
for (const l of layouts) await wait(await tables.write.createTable([{ ...base, ...l }], { gas: GAS }));
console.log("tables", await tables.read.tableCount());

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
