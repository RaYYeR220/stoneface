# Threat model

What Stoneface keeps secret, from whom, and what it does not protect.

## Parties

| Party | Can it see a hole card? | Why |
|---|---|---|
| You (seat owner and your session key) | Your own two, yes | The contract grants your addresses decryption rights on your two cards, nothing else. |
| Other players | No | No grant. A card only becomes public if its owner wins a showdown or clicks Show. |
| Spectators | No | Same as other players. |
| The table contract | Computes on cards, never reads them | It holds the right to compute on ciphertext (the FHE ACL), not a decryption key. |
| Whoever deployed the contracts | No | There is no admin path to any card: no owner function grants decryption, and the code is verified on-chain. |
| The house (bot bankroll) | No | The house only funds bot seats. Bot cards are granted to no account at all. |
| A bot | No, not even its own | Bot cards are readable by no account; the bot decides on ciphertext and only its action is decrypted. |
| The Zama network (coprocessors, relayer, KMS) | No | Decryption needs a threshold of the KMS nodes (9 of 13 for user decryption, 7 of 13 for public decryption on Sepolia). Coprocessors compute on ciphertext. |

## What is public by design

At a real table these are visible to everyone, and here they are public on-chain:

- Seats, stacks, every bet, call, raise and fold, and the pot.
- Board cards, once their street opens (decrypted by the network, proof checked on-chain).
- Which seat won each pot.
- The winning hand at a showdown (the winner shows, as in live poker).
- A bot's action and bet size (never its cards or its strength).
- The cUSDT amounts that enter and leave a table (buy-in and cash-out). Your wallet balance itself stays encrypted.

## What never becomes public

- Folded hands.
- Losing hands at a showdown, unless their owner clicks Show.
- Bot hole cards, unless the bot wins a showdown.
- The order of the deck. No full deck ever exists: each card is drawn from the cards still in it at the moment it is needed, under encryption. Board cards for later streets do not exist until their street.
- Bot strength and every intermediate value of a bot's decision.

## Randomness

Cards are drawn with `FHE.randEuint32`. The network generates the value inside FHE from a seed that mixes on-chain data with a key no single party holds, so nobody, the block proposer included, can predict or read a card when the deal transaction runs. A proposer could still reorder or delay the deal transaction, but blindly: it cannot tell a good deal from a bad one, because the result stays encrypted. There is no commit-reveal step and no player can re-roll a deal: the deal is written in the same transaction that draws it.

Each card is uniform over the cards not yet dealt. The draw maps a 26-bit random value onto the remaining cards with a multiply-and-shift, which leaves a relative bias of at most 52 / 2^26 (about 7.7 × 10⁻⁷) between cards. See [FAIRNESS.md](FAIRNESS.md) for the algorithm and the measured distribution.

## Integrity

- Every decrypted value the contract acts on (board cards, bot decisions, showdown winners, buy-in checks) arrives with the network's signatures and is checked on-chain with `FHE.checkSignatures` against the exact handles the contract stored. A proof can be used once: state is latched before it is verified, so a replayed proof reverts.
- Bot decisions are replayed through the plaintext betting rules, which remain the authority on chips. A decision the rules would not accept is softened (raise to call, call to check, check to fold) instead of stalling the table.
- Buy-ins are encrypted transfers. The table learns only whether the amount matched the requested buy-in; if not, the token refunds the transfer and the seat is freed.
- Anyone can push a hand forward (`advance`, proofs) and anyone can run out an absent player's clock (`timeout`). No step depends on a particular server.
- **Show** checks who held the seat in that hand, recorded when the hand started, not who sits there now. Someone who takes a freed seat cannot open the previous player's cards.
- Only a seated player can start a hand. A player whose clock runs out is checked for once if they can check, otherwise folded, and sits out of later hands until they come back, so an absent player is not dealt in to lose blinds forever. A player already sitting out gets no clock on their next turn and is folded, so a hand someone walked away from finishes within one clock. Between hands, anyone may cash out a player who is sitting out, or any seat once the table has been idle for five minutes; the chips go to that player's own address, never to the caller.
- Cashing out never blocks a table. If the token refuses a transfer, the chips are recorded as owed and the player withdraws them later.
- A move that carries a proof somebody else already posted still goes through: the stale proof is skipped, not replayed.
- Buy-ins are capped at 1,000,000 chips, so no table total can overflow.
- Each transaction stays inside the network's FHE budget (20M HCU): cards are dealt in batches sized by their measured cost, and bot strengths and showdown scores are capped per transaction. A long step simply continues in the next call.

## Honest limits

- **A compromised device sees what you see.** Your cards are decrypted in your browser. Malware on your machine can read them off your screen, which is how the "superuser" attacks reported against high-stakes players in October 2026 worked. Stoneface removes the operator from the trust model; it cannot protect an infected computer.
- **The session key lives in your browser** (localStorage) so the table never opens a wallet popup. It holds a little test ETH for gas and, for guests, the test chips. Clearing site data loses it.
- **Bot strategy is public code.** Anyone can read how the bots play and exploit it. The cards stay hidden; the policy does not.
- **Timing and sizing leak what they leak at any table.** How fast you act and how much you bet are public, as they are in live poker.
- **Showdown category.** Revealing the winner's cards also reveals the winning category. Losing hands reveal nothing, but in a two-player showdown the loser is known to hold a hand that lost to the shown one.
- **Test token observers.** The Sepolia cUSDT test token supports compliance observers who can decrypt balances. That is a property of the token, not of the table, and it never touches cards.
- **Unlisted tables are not secret.** The invite code is checked against a hash, but the code itself travels in calldata when someone sits down with it, so anyone watching the chain can reuse it. The link keeps the code in the URL fragment so it never reaches a server log.
- **The house bankroll has no withdrawal path.** It is test cUSDT that funds bot seats, and a second deposit cannot start while one is waiting for its check.
- **Relayer liveness.** Encryption and decryption go through the network's relayer. If it is down, hands pause in a waiting stage and resume when it returns; nothing is lost and nothing can be forced.
- **Not audited.** This project is not audited, endorsed or operated by Zama. Use at your own risk.
