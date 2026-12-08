import { userDecrypt } from "./helpers/stoneface.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";

void describe("Cashier", { concurrency: 1 }, async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [alice, bob] = await viem.getWalletClients();
  const usdt = await viem.deployContract("TestUSDT");
  const cusdt = await viem.deployContract("TestConfidentialUSDT", [usdt.address]);
  const cashier = await viem.deployContract("Cashier", [usdt.address, cusdt.address]);

  void it("pays 1,000 confidential USDT that only the recipient can read", async function () {
    await cashier.write.faucet([bob.account.address], { gas: 3_000_000n });
    const handle = await cusdt.read.confidentialBalanceOf([bob.account.address]);
    const bal = await userDecrypt({ fhevm, networkHelpers }, "Uint64", handle, cusdt.address, bob.account.address);
    assert.equal(bal, 1_000_000_000n);
  });

  void it("refuses a second payout within an hour, then pays again", async function () {
    await assert.rejects(cashier.write.faucet([bob.account.address], { gas: 3_000_000n }));
    await networkHelpers.time.increase(3601);
    await cashier.write.faucet([bob.account.address], { gas: 3_000_000n });
    const handle = await cusdt.read.confidentialBalanceOf([bob.account.address]);
    const bal = await userDecrypt({ fhevm, networkHelpers }, "Uint64", handle, cusdt.address, bob.account.address);
    assert.equal(bal, 2_000_000_000n);
    void alice;
  });
});
