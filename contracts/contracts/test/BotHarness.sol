// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {BotBrain} from "../libs/BotBrain.sol";

/// @dev Test harness for BotBrain. Inputs are trivially encrypted so tests can drive exact states.
contract BotHarness is ZamaEthereumConfig {
    BotBrain.Chain private chainState;
    BotBrain.Seat[6] private seats;
    euint8 public lastStrength;
    euint8[6] private codes;
    euint32[6] private raises;

    function strengthPre(uint8 a, uint8 b) external {
        _keep8(lastStrength = BotBrain.preflopStrength(FHE.asEuint8(a), FHE.asEuint8(b)));
    }

    function strengthPost(uint8[] calldata board, uint8 a, uint8 b) external {
        _keep8(lastStrength = BotBrain.postflopStrength(board, FHE.asEuint8(a), FHE.asEuint8(b)));
    }

    function boardCategory(uint8[] calldata board) external pure returns (uint8) {
        return BotBrain.boardCategory(board);
    }

    function setChain(uint32 curBet, uint32 minRaise, uint32 pot, uint8 raisesSoFar) external {
        chainState.curBet = FHE.allowThis(FHE.asEuint32(curBet));
        chainState.minRaise = FHE.allowThis(FHE.asEuint32(minRaise));
        chainState.pot = FHE.allowThis(FHE.asEuint32(pot));
        chainState.raises = FHE.allowThis(FHE.asEuint8(raisesSoFar));
    }

    function setSeat(uint8 i, uint32 committed, uint32 stack, bool folded, bool allIn, bool acted) external {
        BotBrain.Seat storage s = seats[i];
        s.committed = FHE.allowThis(FHE.asEuint32(committed));
        s.stack = FHE.allowThis(FHE.asEuint32(stack));
        s.folded = FHE.allowThis(FHE.asEbool(folded));
        s.allIn = FHE.allowThis(FHE.asEbool(allIn));
        s.acted = FHE.allowThis(FHE.asEbool(acted));
    }

    function runChain(
        uint8[] calldata chain,
        uint8[] calldata strengths,
        uint8[] calldata rolls,
        uint8 street,
        uint32 bigBlind,
        uint8 from,
        uint8 to
    ) external {
        for (uint256 i = from; i < to; i++) {
            (euint8 c, euint32 r) = BotBrain.step(
                chainState,
                seats,
                chain[i],
                chain,
                FHE.asEuint8(strengths[i]),
                FHE.asEuint8(rolls[i]),
                street,
                bigBlind
            );
            codes[chain[i]] = c;
            raises[chain[i]] = r;
            _keep8(c);
            _keep32(r);
        }
        _keep32(chainState.curBet);
        _keep32(chainState.minRaise);
        _keep32(chainState.pot);
        _keep8(chainState.raises);
        for (uint256 i = 0; i < chain.length; i++) {
            BotBrain.Seat storage s = seats[chain[i]];
            _keep32(s.committed);
            _keep32(s.stack);
            _keepB(s.folded);
            _keepB(s.allIn);
            _keepB(s.acted);
        }
    }

    function decision(uint8 seat) external view returns (euint8, euint32) {
        return (codes[seat], raises[seat]);
    }

    function chainView() external view returns (euint32, euint32, euint32, euint8) {
        return (chainState.curBet, chainState.minRaise, chainState.pot, chainState.raises);
    }

    function seatView(uint8 i) external view returns (euint32, euint32, ebool, ebool, ebool) {
        BotBrain.Seat storage s = seats[i];
        return (s.committed, s.stack, s.folded, s.allIn, s.acted);
    }

    function _keep8(euint8 v) private {
        FHE.allowThis(v);
        FHE.allow(v, msg.sender);
    }

    function _keep32(euint32 v) private {
        FHE.allowThis(v);
        FHE.allow(v, msg.sender);
    }

    function _keepB(ebool v) private {
        FHE.allowThis(v);
        FHE.allow(v, msg.sender);
    }
}
