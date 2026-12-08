// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {DeckLib} from "../libs/DeckLib.sol";

/// @dev Test harness: deals cards and lets the caller decrypt them.
contract DeckHarness is ZamaEthereumConfig {
    DeckLib.Deck private deck;
    euint8[] public cards;

    function deal(uint8 n) external {
        euint8[] memory dealt = DeckLib.deal(deck, n);
        for (uint256 i = 0; i < dealt.length; i++) {
            FHE.allowThis(dealt[i]);
            FHE.allow(dealt[i], msg.sender);
            cards.push(dealt[i]);
        }
    }

    function newDeck() external {
        DeckLib.reset(deck);
        delete cards;
    }

    function cardCount() external view returns (uint256) {
        return cards.length;
    }
}
