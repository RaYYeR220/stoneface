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
| StonefaceTables | [0x30162331ebacfb27b6810dc75bc9b93da30aed51](https://sepolia.etherscan.io/address/0x30162331ebacfb27b6810dc75bc9b93da30aed51#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x30162331ebacfb27b6810dc75bc9b93da30aed51) |
| HandCrypto | [0x5ee24fa2954442b89e63500c0b5c5516037aae71](https://sepolia.etherscan.io/address/0x5ee24fa2954442b89e63500c0b5c5516037aae71#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x5ee24fa2954442b89e63500c0b5c5516037aae71) |
| DeckLib | [0xb1a8d111067edd903484ea9485da3ded8b3f6cf3](https://sepolia.etherscan.io/address/0xb1a8d111067edd903484ea9485da3ded8b3f6cf3#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xb1a8d111067edd903484ea9485da3ded8b3f6cf3) |
| HandEval | [0x8a06447f572d6d6787733ae8583032983ef72090](https://sepolia.etherscan.io/address/0x8a06447f572d6d6787733ae8583032983ef72090#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x8a06447f572d6d6787733ae8583032983ef72090) |
| BotBrain | [0x86699bcc748b06872f952e96d8deb03048eeefef](https://sepolia.etherscan.io/address/0x86699bcc748b06872f952e96d8deb03048eeefef#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x86699bcc748b06872f952e96d8deb03048eeefef) |
| RulesLib | [0xc4d7674a2355ad679572783d9843317d195a1c83](https://sepolia.etherscan.io/address/0xc4d7674a2355ad679572783d9843317d195a1c83#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xc4d7674a2355ad679572783d9843317d195a1c83) |
| Cashier | [0xc0341a771b1916f8c444b3edc69bbb4092ead6ac](https://sepolia.etherscan.io/address/0xc0341a771b1916f8c444b3edc69bbb4092ead6ac#code) · [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xc0341a771b1916f8c444b3edc69bbb4092ead6ac) |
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
