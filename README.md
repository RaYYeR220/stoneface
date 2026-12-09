# Stoneface

**No-limit Texas Hold'em where nobody can see the cards: not the other players, not the table, not the people who deployed it.**

<!-- num:headline -->
5,100 cards dealt under encryption: 0 duplicates. 1,000,000 hands scored by the showdown evaluator: 0 differences from brute force.
<!-- /num -->

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Play:** https://stoneface-poker.vercel.app · **Video (2 min):** https://youtu.be/PdqzsfUfRg8 · **Review in five minutes:** [JUDGES.md](JUDGES.md) · **Hands played on Sepolia, every transaction:** [PROOF.md](PROOF.md) · **Claims and evidence:** [CLAIMS.md](CLAIMS.md)

In 2008 the Kahnawake Gaming Commission found that an insider at UltimateBet had used a "superuser" account that showed him every player's hole cards. It later put the losses at $22.1 million. An online poker room is a server that sees every card; you have to trust whoever runs it.

Stoneface is a poker room with no one to trust. It runs on Ethereum Sepolia with Zama's fully homomorphic encryption (FHEVM): cards are dealt, held, bet on and judged while encrypted.

- **Nobody holds the deck order.** Each card is drawn on-chain from the cards still in the deck, inside FHE. No shuffled deck exists anywhere, and the turn and river do not exist until their street.
- **Your cards open only on your device.** The contract grants decryption of your two cards to you and nobody else.
- **Showdowns are judged without looking.** Hands are scored under encryption and only the winner of each pot is decrypted. The winner shows; a losing hand stays hidden forever unless its owner clicks Show. At a real table somebody has to look at the cards to judge them.
- **Empty seats are bots that play blind.** A bot's cards are granted to no account at all. It reads its own hand under encryption and only its move is ever decrypted.
- **Chips are confidential.** You buy in with Zama's ERC-7984 cUSDT test token; your balance stays encrypted, while stacks and bets are public, as at any table.
- **No popups, no install.** A session key in your browser plays for you; test ETH and test chips are handed out automatically.
- **Two to six seats.** Heads-up against one bot, short-handed, a full six-max ring with five bots, or an unlisted table you open for friends with an invite link.
- **Nobody can freeze a table.** If a player closes their tab mid-hand, anyone's browser can finish the hand: the clock checks for them once, then folds, and they sit out. Between hands a player who is sitting out, or who left the table idle for five minutes, can be cashed out by anyone, with the chips going back to their own wallet.

## Who can see what

| Value | Encrypted | Who can decrypt it | Public when |
|---|---|---|---|
| Your hole cards | yes | you (owner and session key) | you win a showdown or click Show |
| Another player's hole cards | yes | that player | they win a showdown or click Show |
| Bot hole cards | yes | no one | the bot wins a showdown |
| Undealt cards / deck order | never exists | no one | never |
| Board cards | yes, until their street | everyone, once their street opens | their street |
| Bot strength and reasoning | yes | no one | never |
| Bot action and bet size | yes, until decided | everyone | as soon as it acts |
| Pot winners | yes | everyone | at showdown |
| Your cUSDT balance | yes | you | never |
| Stacks, bets, pot | no | everyone | always, as at a real table |

## How a hand runs

1. **Deal.** `startHand` posts the blinds and deals two encrypted cards per seat (`DeckLib`). Your browser decrypts yours.
2. **Bots read their cards.** Each bot computes its strength from its encrypted cards (`BotBrain`).
3. **Betting.** You act from the browser. Bots that act back to back decide together in one transaction over an encrypted betting state, then one batch of decisions is decrypted by the network and replayed through the betting rules (`PokerRules`).
4. **Board.** When a street opens, its cards are dealt under encryption and made publicly decryptable. The network's proof is checked on-chain before any bot reads them.
5. **Showdown.** Each remaining hand is scored under encryption (`HandEval`). For every pot (side pots included) the contract decrypts only who won it, pays out, and opens the winners' cards.

Any browser at the table pushes these steps forward; each one is a permissionless call, so the game needs no server of its own. Your move can carry the pending decryption proof, so most turns cost a single transaction.

## Fairness

<!-- num:deal -->
Dealt <b>5,100</b> cards in <b>300</b> full 17-card decks on the FHEVM mock: <b>0</b> duplicates; χ² = <b>34.52</b> over 52 cards (51 degrees of freedom; the 0.1% critical value is 87.97). Every card came up between <b>80</b> and <b>115</b> times against an expectation of 98.1.
<!-- /num -->

<!-- num:showdown -->
<b>1,000,000</b> random deals through the TypeScript evaluator: <b>0</b> differences from brute force. <b>300</b> random hands scored under encryption on the FHEVM mock: <b>0</b> differences, at most <b>6.53M</b> HCU per hand (limit 20M per transaction) and an encrypted depth of <b>1.40M</b> (limit 5M).
<!-- /num -->

The algorithms, the bias bound and how to check any hand yourself are in [docs/FAIRNESS.md](docs/FAIRNESS.md). What leaks and what does not is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Repository

```
contracts/          Solidity (Hardhat 3, FHEVM)
  StonefaceTables.sol   tables, seats, cUSDT buy-ins, the hand state machine
  libs/DeckLib.sol      dealing without replacement under encryption
  libs/HandEval.sol     encrypted 7-card hand scoring against a public board
  libs/BotBrain.sol     the blind bot: encrypted strength and chained decisions
  libs/HandCrypto.sol   the encrypted half of a hand, resumable step by step
  libs/PokerRules.sol   no-limit betting rules, side pots and payouts (plaintext)
  Cashier.sol           one-transaction test chips
packages/engine/    the same poker in TypeScript: the tests' oracle and the app's model
app/                Next.js app: session keys, encrypted buy-ins, the table, receipts
docs/               fairness and threat model
results/            measured numbers the docs are rendered from
```

## Run it

Requirements: Node 22.23+.

```bash
# contracts and tests (FHEVM cleartext mock, no keys needed)
cd contracts && npm install && npx hardhat test

# the engine's tests (includes the 1M-hand evaluator fuzz)
cd packages/engine && npm install && npm test

# a local network with everything deployed
cd contracts && npx hardhat node                                   # terminal 1
cd contracts && npx hardhat run scripts/local.ts --network localhost   # terminal 2
cd app && npm install && node scripts/sync-contracts.mjs
echo "NEXT_PUBLIC_STONEFACE_NETWORK=localhost" > .env.local
echo "LOCAL_FAUCET_PRIVATE_KEY=<any funded hardhat node key>" >> .env.local
npm run dev
```

## Disclaimer

This project is not audited, endorsed or operated by Zama. Use at your own risk. Sepolia test tokens only.

## License

MIT
