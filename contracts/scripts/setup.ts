// Funds the house bankroll with an encrypted cUSDT deposit and opens the default tables.
// Reads and updates deployments/sepolia.json.
import { readFileSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { encodeAbiParameters, parseAbi, type Hex } from "viem";
import { liveFhe } from "./lib/fhe.ts";
import { fees } from "./lib/fees.ts";

const CHIP_UNIT = 10_000n;
const HOUSE_CHIPS = BigInt(process.env.HOUSE_CHIPS ?? "20000000");
const dep = JSON.parse(readFileSync("deployments/sepolia.json", "utf8"));
const { viem } = await network.create();
const pc = await viem.getPublicClient();
const [w] = await viem.getWalletClients();
const me = w.account.address;
const fhe = await liveFhe(process.env.SEPOLIA_RPC_URL!);
const tables = await viem.getContractAt("StonefaceTables", dep.contracts.StonefaceTables);
const wait = async (hash: Hex) => {
  const rc = await pc.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`tx failed ${hash}`);
  return rc;
};

if (process.env.SKIP_HOUSE !== "1") {
  // Idempotent: a deposit already waiting for its check (an earlier run that stopped halfway) is
  // confirmed rather than repeated.
  let depositBlock = await pc.getBlockNumber();
  if ((await tables.read.houseDeposit())[2]) {
    console.log("a house deposit is already waiting for its check; confirming it");
  } else {
  // Fresh test cUSDT for the bankroll: mint test USDT (open mint) and wrap it.
  const erc20 = parseAbi(["function mint(address to, uint256 amount)", "function approve(address spender, uint256 value) returns (bool)"]);
  const wrap = parseAbi(["function wrap(address to, uint256 amount) returns (bytes32)"]);
  const units = HOUSE_CHIPS * CHIP_UNIT;
  await wait(await w.writeContract({ address: dep.tokens.usdt, abi: erc20, functionName: "mint", args: [me, units], ...(await fees(pc)) }));
  await wait(await w.writeContract({ address: dep.tokens.usdt, abi: erc20, functionName: "approve", args: [dep.tokens.cusdt, 0n], ...(await fees(pc)) }));
  await wait(await w.writeContract({ address: dep.tokens.usdt, abi: erc20, functionName: "approve", args: [dep.tokens.cusdt, units], ...(await fees(pc)) }));
  await wait(await w.writeContract({ address: dep.tokens.cusdt, abi: wrap, functionName: "wrap", args: [me, units], gas: 3_000_000n, ...(await fees(pc)) }));
  const wrapper = parseAbi([
    "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  ]);
  const amount = HOUSE_CHIPS * CHIP_UNIT;
  const enc = await fhe.encryptUint64(amount, dep.tokens.cusdt, me);
  const data = encodeAbiParameters([{ type: "uint8" }, { type: "uint64" }], [2, HOUSE_CHIPS]);
  const rc = await wait(
    await w.writeContract({
      address: dep.tokens.cusdt,
      abi: wrapper,
      functionName: "confidentialTransferAndCall",
      args: [dep.contracts.StonefaceTables, enc.handle, enc.inputProof, data],
      gas: 8_000_000n,
      ...(await fees(pc)),
    }),
  );
  console.log("deposit tx", rc.transactionHash);
  depositBlock = rc.blockNumber;
  }
  // Read at (or after) the deposit's own block: load-balanced RPC nodes can trail by a block.
  const [, ok] = await tables.read.houseDeposit({ blockNumber: depositBlock });
  const p = await fhe.prove([ok]);
  console.log("deposit ok", p.values);
  const rc2 = await wait(await tables.write.confirmHouseDeposit([p.cleartexts, p.proof], { gas: 3_000_000n, ...(await fees(pc)) }));
  console.log("confirm tx", rc2.transactionHash, "house chips", await tables.read.houseChips());
}

const zero = `0x${"00".repeat(32)}` as Hex;
const base = { smallBlind: 50, bigBlind: 100, minBuyIn: 2_000, maxBuyIn: 10_000, actionTimeout: 90, inviteHash: zero };
const layouts = JSON.parse(process.env.LAYOUTS ?? "[[2,1],[2,1],[2,1],[2,1],[3,2],[3,2],[6,5],[4,0]]") as [number, number][];
for (const [maxSeats, botSeats] of layouts) {
  const rc = await wait(await tables.write.createTable([{ ...base, maxSeats, botSeats }], { gas: 3_000_000n, ...(await fees(pc)) }));
  console.log("table", maxSeats, "seats,", botSeats, "bots", rc.transactionHash);
}
dep.tables = Number(await tables.read.tableCount());
writeFileSync("deployments/sepolia.json", JSON.stringify(dep, null, 2) + "\n");
console.log("tables", dep.tables, "house chips", await tables.read.houseChips());
process.exit(0);
