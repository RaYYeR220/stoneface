// Deploys a dealing harness and prints the gas used per dealing transaction.
import { network } from "hardhat";

const { viem } = await network.connect();
const pc = await viem.getPublicClient();
const lib = await viem.deployContract("DeckLib");
const h = await viem.deployContract("DeckHarness", [], { libraries: { DeckLib: lib.address } });
console.log("DeckLib", lib.address, "DeckHarness", h.address);
let t = 0;
for (const n of [1, 1, 4, 1, 4, 4, 1, 1]) {
  const hash = await h.write.deal([n], { gas: 16_000_000n });
  const rc = await pc.waitForTransactionReceipt({ hash });
  console.log(JSON.stringify({ from: t, n, gas: Number(rc.gasUsed), status: rc.status, hash }));
  t += n;
}
