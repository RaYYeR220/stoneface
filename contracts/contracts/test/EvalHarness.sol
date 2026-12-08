// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {HandEval} from "../libs/HandEval.sol";

/// @dev Test harness for HandEval. Plain inputs are trivially encrypted; the circuit is the same.
contract EvalHarness is ZamaEthereumConfig {
    euint32 public lastScore;
    euint8 public lastCategory;

    function evalPlain(uint8[5] calldata board, uint8 a, uint8 b) external {
        _store(HandEval.score(board, FHE.asEuint8(a), FHE.asEuint8(b)));
    }

    function evalEncrypted(
        uint8[5] calldata board,
        externalEuint8 a,
        bytes calldata proofA,
        externalEuint8 b,
        bytes calldata proofB
    ) external {
        _store(HandEval.score(board, FHE.fromExternal(a, proofA), FHE.fromExternal(b, proofB)));
    }

    function categoryPlain(uint8[] calldata board, uint8 a, uint8 b) external {
        lastCategory = HandEval.category(board, FHE.asEuint8(a), FHE.asEuint8(b));
        FHE.allowThis(lastCategory);
        FHE.allow(lastCategory, msg.sender);
    }

    function _store(euint32 s) private {
        lastScore = s;
        FHE.allowThis(s);
        FHE.allow(s, msg.sender);
    }
}
