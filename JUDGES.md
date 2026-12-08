# Reviewing Stoneface in five minutes

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

## 1. Play a hand (2 minutes, nothing to install)

1. Open **https://stoneface-poker.vercel.app** and press **Sit down**.
2. Pick a **heads-up** table and press **Sit in seat 1**. A session key is created in your browser, gets a little Sepolia ETH and 1,000 test cUSDT, and sends an encrypted buy-in. No wallet popup at any point. (If you would rather hold the chips in your own wallet, choose "my wallet": it signs once, for the buy-in.)
3. Play. Your two cards decrypt on your device only; the bot's cards stay ciphertext. Watch the line under the board: dealing under encryption, the bot deciding blind, the network decrypting the board, the showdown judged under encryption.
4. At showdown only the winner's cards open. If you lose, yours stay sealed; **Show my last hand** opens them if you want.
5. If another reviewer left a table mid-hand, that table offers **Finish the hand and sit**: your browser plays out their clock (their chips go back to their own wallet) and takes the seat. Any other table works too.

## 2. Verify it (2 minutes)

- **Verify this hand** (under the table, or `/hand/<table>/<hand>`) lists every transaction of the hand with its ciphertext handles, and asks the FHEVM access-control list, live, who may decrypt each card. A folded or losing hand answers "not publicly decryptable"; the winner's answers "public".
- **/fairness** shows the distribution of every board card the network has opened on this deployment, next to the measured numbers below.
- Contracts are verified on Etherscan and Sourcify:

<!-- num:contracts -->
| Contract | Sepolia address |
|---|---|
| StonefaceTables | [0x7454bb8ecaed11d2129aa005419867d552a23a4a](https://sepolia.etherscan.io/address/0x7454bb8ecaed11d2129aa005419867d552a23a4a#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x7454bb8ecaed11d2129aa005419867d552a23a4a) |
| HandCrypto | [0xde8987b4dbbf813791c2250f59af4b06bee14be4](https://sepolia.etherscan.io/address/0xde8987b4dbbf813791c2250f59af4b06bee14be4#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xde8987b4dbbf813791c2250f59af4b06bee14be4) |
| DeckLib | [0x97c688ee3270d98cc3108068a1f17cdf3cb7df50](https://sepolia.etherscan.io/address/0x97c688ee3270d98cc3108068a1f17cdf3cb7df50#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x97c688ee3270d98cc3108068a1f17cdf3cb7df50) |
| HandEval | [0xe4ced0d1b83aef05dea45f620926c8fc0ba3d80d](https://sepolia.etherscan.io/address/0xe4ced0d1b83aef05dea45f620926c8fc0ba3d80d#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xe4ced0d1b83aef05dea45f620926c8fc0ba3d80d) |
| BotBrain | [0xc1722d4fe5b1a49484a91ffdd35b55a8bf1e6a59](https://sepolia.etherscan.io/address/0xc1722d4fe5b1a49484a91ffdd35b55a8bf1e6a59#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xc1722d4fe5b1a49484a91ffdd35b55a8bf1e6a59) |
| RulesLib | [0x088efc24d2b939a0197f7e6e7f2d00b4895b015e](https://sepolia.etherscan.io/address/0x088efc24d2b939a0197f7e6e7f2d00b4895b015e#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x088efc24d2b939a0197f7e6e7f2d00b4895b015e) |
| Cashier | [0xef599fd877eaf17dc212e92d7fc6e3432393ab59](https://sepolia.etherscan.io/address/0xef599fd877eaf17dc212e92d7fc6e3432393ab59#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xef599fd877eaf17dc212e92d7fc6e3432393ab59) |
<!-- /num -->

Chips are Zama's Sepolia cUSDT test token, `0x4E7B06D78965594eB5EF5414c357ca21E1554491` (ERC-7984).

## 3. Run it (1 minute to start)

```bash
cd contracts && npm install && npx hardhat test       # every contract test, on the FHEVM cleartext mock
cd packages/engine && npm install && npm test         # rules, pots, bots and the 1M-hand evaluator fuzz
```

## The criteria, and where to look

| Criterion | What to look at |
|---|---|
| **Gameplay & UX** | One click to a seat, no wallet popups (session key), bots in every empty seat, a turn costs one transaction because your move carries the pending decryption proof. `app/src/components/table/TableScreen.tsx`, `app/src/lib/crank.ts`. |
| **Confidentiality design** | Hole cards decrypt for their owner only; bot cards for nobody; no deck order ever exists; the showdown decrypts one bit per hand per pot; losing hands are never opened. Without encryption the game collapses: every hole card would be on the explorer. [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), `contracts/contracts/libs/HandCrypto.sol`. |
| **Fairness** | Cards come from `FHE.randEuint32`, drawn uniformly from the cards left (`DeckLib.sol`); every board card and every winner bit is decrypted with the network's signatures checked on-chain; each hand has a receipt. [docs/FAIRNESS.md](docs/FAIRNESS.md). |
| **Functionality** | Full hands on Sepolia from the live site: deal, bots, board, side pots, showdown, payout, cash-out. Contract suite runs whole hands end to end (`contracts/test/Hand.test.ts`, `Seats.test.ts`). |
| **Demo quality** | The video walks one live hand end to end on Sepolia. |
| **Code quality** | Every encrypted component has a plaintext twin in `packages/engine` used as its test oracle: the evaluator is checked against brute force on a million deals, the bot chain decision by decision, the betting rules field by field over 300 random hands. Numbers in the docs are rendered from `results/bench.json`. |

## Measured

<!-- num:deal -->
Dealt <b>5,100</b> cards in <b>300</b> full 17-card decks on the FHEVM mock: <b>0</b> duplicates; χ² = <b>34.52</b> over 52 cards (51 degrees of freedom; the 0.1% critical value is 87.97). Every card came up between <b>80</b> and <b>115</b> times against an expectation of 98.1.
<!-- /num -->

<!-- num:showdown -->
<b>1,000,000</b> random deals through the TypeScript evaluator: <b>0</b> differences from brute force. <b>300</b> random hands scored under encryption on the FHEVM mock: <b>0</b> differences, at most <b>6.53M</b> HCU per hand (limit 20M per transaction) and an encrypted depth of <b>1.40M</b> (limit 5M).
<!-- /num -->

What is and is not claimed, with the evidence for each, is in [CLAIMS.md](CLAIMS.md).
