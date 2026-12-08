// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {DeckLib} from "./libs/DeckLib.sol";
import {BotBrain} from "./libs/BotBrain.sol";
import {HandCrypto} from "./libs/HandCrypto.sol";
import {PokerRules} from "./libs/PokerRules.sol";
import {RulesLib} from "./libs/RulesLib.sol";

/// @title StonefaceTables
/// @notice No-limit Texas Hold'em for two to six seats where nobody can see the cards.
///
/// - Cards are dealt from a 52-card deck under encryption (DeckLib). Nobody ever holds the order.
/// - Hole cards decrypt only for the seat's owner and its session key. Bot cards decrypt for nobody.
/// - Board cards are made publicly decryptable when their street opens and proven on-chain with the
///   network's signatures before anything depends on them.
/// - Showdowns are judged under encryption (HandEval): only the winner of each pot is decrypted, and
///   only winning hands are revealed. A losing hand stays hidden unless its owner chooses to show it.
/// - Empty seats are house bots that play their own cards blind (BotBrain).
/// - Chips are the confidential cUSDT token (ERC-7984). Stacks and bets are public, as at any table.
///
/// Heavy steps (dealing, bot strength, bot decisions, showdown scoring) are resumable: each call does as
/// much as its gas allows and anyone can push the hand forward with `advance`. Steps that wait for a
/// decryption take the decryption proof from anyone.
contract StonefaceTables is ZamaEthereumConfig, IERC7984Receiver {
    // ------------------------------------------------------------------ constants

    uint64 public constant CHIP_UNIT = 10_000; // token base units per chip: 1 chip = 0.01 cUSDT
    uint8 internal constant MAX_SEATS = 6;
    uint8 internal constant NO_SEAT = 255;
    uint32 internal constant MIN_TIMEOUT = 30;
    uint64 internal constant IDLE_RELEASE = 300; // an untouched seat may be cashed out by anyone after this
    uint32 internal constant MAX_BUY_IN = 1_000_000; // chips; keeps every table total far inside uint32
    uint32 internal constant MAX_TIMEOUT = 600;

    uint8 internal constant DATA_BUY_IN = 1;
    uint8 internal constant DATA_HOUSE = 2;

    // ------------------------------------------------------------------ types

    enum SeatStatus {
        Empty,
        Pending,
        Active
    }

    enum Stage {
        Idle,
        Dealing, // hole cards
        BotStrength, // bots read their own (encrypted) hands for this street
        Betting, // waiting for a human
        BotChain, // bots deciding, under encryption
        AwaitBots, // bot decisions are being decrypted
        DealingBoard,
        AwaitBoard, // board cards are being decrypted
        Showdown, // scoring contenders under encryption
        AwaitShowdown // pot winners are being decrypted
    }

    enum ProofKind {
        None,
        Board,
        Bots
    }

    struct PendingProof {
        ProofKind kind;
        bytes cleartexts;
        bytes proof;
    }

    struct TableConfig {
        uint32 smallBlind;
        uint32 bigBlind;
        uint32 minBuyIn;
        uint32 maxBuyIn;
        uint8 maxSeats;
        uint8 botSeats;
        uint32 actionTimeout;
        bytes32 inviteHash; // zero: anyone may sit
    }

    struct Seat {
        SeatStatus status;
        bool isBot;
        bool leaving;
        bool sittingOut; // set when the action clock runs out; cleared by acting or sitIn
        address owner;
        address actor;
        uint32 stack;
        uint32 pendingBuyIn;
        ebool pendingOk;
    }

    struct Table {
        TableConfig cfg;
        address creator;
        uint8 button;
        uint32 handNo;
        Stage stage;
        uint64 deadline;
        uint64 idleSince; // when the table last went quiet: end of the last hand, or a new seat
        Seat[6] seats;
    }

    struct HouseDeposit {
        uint64 chipsAmount;
        ebool ok;
        bool open;
    }

    // ------------------------------------------------------------------ storage

    IERC7984 public immutable chips;
    address public immutable house;
    uint64 public houseChips;
    uint256 public tableCount;

    mapping(uint256 => Table) private _tables;
    mapping(uint256 => PokerRules.Hand) private _hands;
    mapping(uint256 => HandCrypto.Secret) private _secret;
    mapping(uint256 => HandCrypto.Progress) private _progress;
    HouseDeposit public houseDeposit;
    /// @notice cUSDT owed to an address whose cash-out transfer could not be made; see withdraw.
    mapping(address => uint64) public owed;

    // ------------------------------------------------------------------ events

    event TableCreated(uint256 indexed tableId, address indexed creator, TableConfig cfg);
    event SeatPending(uint256 indexed tableId, uint8 seat, address indexed owner, address actor, uint32 buyIn);
    event SeatConfirmed(uint256 indexed tableId, uint8 seat, bool ok);
    event SeatFreed(uint256 indexed tableId, uint8 seat);
    event CashedOut(uint256 indexed tableId, uint8 seat, address indexed owner, uint32 chipsAmount);
    event HandStarted(uint256 indexed tableId, uint32 indexed handNo, uint8 button);
    event StageChanged(uint256 indexed tableId, uint32 indexed handNo, Stage stage);
    event HoleDealt(uint256 indexed tableId, uint32 indexed handNo, uint8 seat, bytes32 card0, bytes32 card1);
    event Acted(uint256 indexed tableId, uint32 indexed handNo, uint8 seat, PokerRules.Action action, uint32 raiseTo, bool bot);
    event BoardDealt(uint256 indexed tableId, uint32 indexed handNo, bytes32[] cards);
    event BoardRevealed(uint256 indexed tableId, uint32 indexed handNo, uint8[] cards);
    event BotsDecided(uint256 indexed tableId, uint32 indexed handNo, uint8[] seats, bytes32[] decisions);
    event ShowdownJudged(uint256 indexed tableId, uint32 indexed handNo, bytes32[] winnerBits);
    event HandSettled(uint256 indexed tableId, uint32 indexed handNo, uint32[6] payout, bool[6] shown, bool showdown);
    event Shown(uint256 indexed tableId, uint32 indexed handNo, uint8 seat, uint8 mask);
    event HouseCredited(uint64 chipsAmount);

    // ------------------------------------------------------------------ errors

    error NotChips();
    error BadConfig();
    error NoSuchTable();
    error BadSeat();
    error SeatTaken();
    error BadBuyIn();
    error WrongInvite();
    error NotSeatOwner();
    error WrongStage(Stage stage);
    error NotYourTurn();
    error TooEarly();
    error HouseTooSmall();
    error NotHouse();
    error NothingPending();
    error NotEnoughPlayers();
    error NotSeated();
    error DepositOpen();

    constructor(IERC7984 chips_, address house_) {
        chips = chips_;
        house = house_;
    }

    // ================================================================== tables & money

    function createTable(TableConfig calldata cfg) external returns (uint256 tableId) {
        if (
            cfg.maxSeats < 2 || cfg.maxSeats > MAX_SEATS || cfg.botSeats >= cfg.maxSeats || cfg.bigBlind == 0
                || cfg.smallBlind == 0 || cfg.smallBlind > cfg.bigBlind || cfg.minBuyIn < cfg.bigBlind
                || cfg.minBuyIn > cfg.maxBuyIn || cfg.maxBuyIn > MAX_BUY_IN || cfg.actionTimeout < MIN_TIMEOUT
                || cfg.actionTimeout > MAX_TIMEOUT
        ) revert BadConfig();
        // Bot seats are paid for by the house bankroll, so only the house opens tables with bots.
        if (cfg.botSeats > 0 && msg.sender != house) revert NotHouse();
        uint64 needed = uint64(cfg.botSeats) * cfg.maxBuyIn;
        if (needed > houseChips) revert HouseTooSmall();
        houseChips -= needed;

        tableId = ++tableCount;
        Table storage t = _tables[tableId];
        t.cfg = cfg;
        t.creator = msg.sender;
        t.button = NO_SEAT;
        // Bots take the last seats.
        for (uint8 i = cfg.maxSeats - cfg.botSeats; i < cfg.maxSeats; i++) {
            Seat storage s = t.seats[i];
            s.status = SeatStatus.Active;
            s.isBot = true;
            s.stack = cfg.maxBuyIn;
        }
        emit TableCreated(tableId, msg.sender, cfg);
    }

    /// @notice Buy-ins and house deposits arrive here through cUSDT's confidentialTransferAndCall.
    /// The amount is encrypted; the seat stays pending until the network proves it matched the
    /// requested buy-in. If it does not match, the token refunds the transfer by itself.
    function onConfidentialTransferReceived(address, address from, euint64 amount, bytes calldata data)
        external
        returns (ebool ok)
    {
        if (msg.sender != address(chips)) revert NotChips();
        uint8 kind = abi.decode(data, (uint8));
        if (kind == DATA_HOUSE) {
            if (from != house) revert NotHouse();
            if (houseDeposit.open) revert DepositOpen();
            (, uint64 chipsAmount) = abi.decode(data, (uint8, uint64));
            ok = FHE.eq(amount, chipsAmount * CHIP_UNIT);
            houseDeposit = HouseDeposit(chipsAmount, ok, true);
        } else {
            (, uint256 tableId, uint8 seat, uint32 buyIn, address actor, bytes32 invite) =
                abi.decode(data, (uint8, uint256, uint8, uint32, address, bytes32));
            Table storage t = _table(tableId);
            if (seat >= t.cfg.maxSeats) revert BadSeat();
            Seat storage s = t.seats[seat];
            if (s.status != SeatStatus.Empty) revert SeatTaken();
            if (buyIn < t.cfg.minBuyIn || buyIn > t.cfg.maxBuyIn) revert BadBuyIn();
            if (t.cfg.inviteHash != bytes32(0) && keccak256(abi.encode(invite)) != t.cfg.inviteHash) {
                revert WrongInvite();
            }
            ok = FHE.eq(amount, uint64(buyIn) * CHIP_UNIT);
            s.status = SeatStatus.Pending;
            s.owner = from;
            s.actor = actor == address(0) ? from : actor;
            s.pendingBuyIn = buyIn;
            s.pendingOk = ok;
            emit SeatPending(tableId, seat, from, s.actor, buyIn);
        }
        FHE.allowThis(ok);
        FHE.allow(ok, msg.sender);
        FHE.makePubliclyDecryptable(ok);
    }

    /// @notice Anyone may confirm a pending seat with the network's proof of the buy-in check.
    function confirmSeat(uint256 tableId, uint8 seat, bytes calldata cleartexts, bytes calldata proof) external {
        Table storage t = _table(tableId);
        if (seat >= MAX_SEATS) revert BadSeat();
        Seat storage s = t.seats[seat];
        if (s.status != SeatStatus.Pending) revert NothingPending();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(s.pendingOk);
        s.status = SeatStatus.Empty; // latch before verifying
        FHE.checkSignatures(handles, cleartexts, proof);
        bool ok = abi.decode(cleartexts, (bool));
        if (ok) {
            s.status = SeatStatus.Active;
            s.stack = s.pendingBuyIn;
            t.idleSince = uint64(block.timestamp);
        } else {
            _clearSeat(s);
        }
        s.pendingBuyIn = 0;
        emit SeatConfirmed(tableId, seat, ok);
    }

    function confirmHouseDeposit(bytes calldata cleartexts, bytes calldata proof) external {
        HouseDeposit memory d = houseDeposit;
        if (!d.open) revert NothingPending();
        houseDeposit.open = false;
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(d.ok);
        FHE.checkSignatures(handles, cleartexts, proof);
        if (abi.decode(cleartexts, (bool))) {
            houseChips += d.chipsAmount;
            emit HouseCredited(d.chipsAmount);
        }
    }

    /// @notice Leave the table. Outside a hand you are paid at once; during a hand you are paid when
    /// it ends (fold first if you do not want to play it out).
    function leave(uint256 tableId, uint8 seat) external {
        Table storage t = _table(tableId);
        if (seat >= MAX_SEATS) revert BadSeat();
        Seat storage s = t.seats[seat];
        if (s.status != SeatStatus.Active || s.isBot) revert BadSeat();
        // Someone who walked away must not hold the seat forever. Between hands, anyone may cash out a
        // player who is sitting out (their clock ran out) or who left the table idle long enough. The
        // chips still go to the seat's owner.
        if (
            msg.sender != s.owner && msg.sender != s.actor
                && (t.stage != Stage.Idle || (!s.sittingOut && block.timestamp <= t.idleSince + IDLE_RELEASE))
        ) revert NotSeatOwner();
        if (t.stage != Stage.Idle && _hands[tableId].seats[seat].inHand) {
            s.leaving = true;
        } else {
            _cashOut(tableId, seat);
        }
    }

    // ================================================================== hand flow

    /// @notice Starts the next hand. Anyone at the table (or anyone at all) may call it.
    function startHand(uint256 tableId) external {
        Table storage t = _table(tableId);
        if (t.stage != Stage.Idle) revert WrongStage(t.stage);
        if (!_seatedHuman(t, msg.sender)) revert NotSeated();

        bool[6] memory occupied;
        bool[6] memory isBot;
        uint32[6] memory stacks;
        uint8 players;
        bool human;
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            Seat storage s = t.seats[i];
            if (s.status == SeatStatus.Active && s.stack > 0 && !s.sittingOut) {
                occupied[i] = true;
                isBot[i] = s.isBot;
                stacks[i] = s.stack;
                players++;
                if (!s.isBot) human = true;
            }
        }
        if (players < 2 || !human) revert NotEnoughPlayers();

        uint8 button = t.button;
        for (uint8 k = 1; k <= MAX_SEATS; k++) {
            uint8 i = uint8((uint256(button == NO_SEAT ? MAX_SEATS - 1 : button) + k) % MAX_SEATS);
            if (occupied[i]) {
                button = i;
                break;
            }
        }
        t.button = button;
        t.handNo++;

        delete _progress[tableId];
        HandCrypto.Progress storage pr = _progress[tableId];
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (!occupied[i]) continue;
            pr.owners[i] = t.seats[i].owner;
            pr.actors[i] = t.seats[i].actor;
        }
        DeckLib.reset(_secret[tableId].deck);
        RulesLib.newHand(_hands[tableId], occupied, isBot, stacks, button, t.cfg.smallBlind, t.cfg.bigBlind);

        emit HandStarted(tableId, t.handNo, button);
        _setStage(tableId, Stage.Dealing);
        _continue(tableId);
    }

    /// @notice A human decision. `p` may carry a pending decryption proof (bot decisions or board
    /// cards) so that a single transaction both settles what came before and makes the move.
    function act(uint256 tableId, uint8 seat, PokerRules.Action action, uint32 raiseTo, PendingProof calldata p)
        external
    {
        Table storage t = _table(tableId);
        // A proof someone else already settled is skipped, so the move itself still lands.
        if (p.kind == ProofKind.Bots && t.stage == Stage.AwaitBots) _applyBots(tableId, p.cleartexts, p.proof);
        else if (p.kind == ProofKind.Board && t.stage == Stage.AwaitBoard) _revealBoard(tableId, p.cleartexts, p.proof);

        PokerRules.Hand storage h = _hands[tableId];
        if (t.stage != Stage.Betting || seat != h.toAct) revert NotYourTurn();
        Seat storage s = t.seats[seat];
        if (msg.sender != s.owner && msg.sender != s.actor) revert NotSeatOwner();
        s.sittingOut = false;

        RulesLib.applyAction(h, seat, action, raiseTo);
        emit Acted(tableId, t.handNo, seat, action, raiseTo, false);
        _drive(tableId);
    }

    /// @notice Settles decrypted bot decisions. Anyone may call it with the network's proof.
    function applyBots(uint256 tableId, bytes calldata cleartexts, bytes calldata proof) external {
        _applyBots(tableId, cleartexts, proof);
    }

    /// @notice Settles decrypted board cards. Anyone may call it with the network's proof.
    function revealBoard(uint256 tableId, bytes calldata cleartexts, bytes calldata proof) external {
        _revealBoard(tableId, cleartexts, proof);
    }

    /// @notice Settles a showdown: pays each pot to the hands the network proved best.
    function settleShowdown(uint256 tableId, bytes calldata cleartexts, bytes calldata proof) external {
        Table storage t = _table(tableId);
        if (t.stage != Stage.AwaitShowdown) revert WrongStage(t.stage);
        HandCrypto.Progress storage pr = _progress[tableId];
        bytes32[] memory handles = pr.pending;
        delete pr.pending;
        _setStage(tableId, Stage.Idle); // latch
        FHE.checkSignatures(handles, cleartexts, proof);
        bool[6][6] memory winners = HandCrypto.readWinners(_secret[tableId], pr, cleartexts);
        uint32[6] memory payout = RulesLib.distribute(pr.potAmounts, winners, pr.potCount, _hands[tableId].button);
        _finishHand(tableId, payout, true);
    }

    /// @notice Pushes any resumable step forward (dealing, bot thinking, showdown scoring).
    function advance(uint256 tableId) external {
        Table storage t = _table(tableId);
        Stage st = t.stage;
        if (st != Stage.Dealing && st != Stage.BotStrength && st != Stage.BotChain && st != Stage.DealingBoard
            && st != Stage.Showdown) revert WrongStage(st);
        _continue(tableId);
    }

    /// @notice After the action clock runs out, anyone may check (or fold) for the player to act.
    function timeout(uint256 tableId) external {
        Table storage t = _table(tableId);
        if (t.stage != Stage.Betting) revert WrongStage(t.stage);
        if (block.timestamp <= t.deadline) revert TooEarly();
        PokerRules.Hand storage h = _hands[tableId];
        uint8 seat = h.toAct;
        PokerRules.Legal memory l = RulesLib.legalActions(h, seat);
        // A first timeout checks when it can; a player already sitting out is folded.
        PokerRules.Action a =
            l.canCheck && !t.seats[seat].sittingOut ? PokerRules.Action.Check : PokerRules.Action.Fold;
        RulesLib.applyAction(h, seat, a, 0);
        emit Acted(tableId, t.handNo, seat, a, 0, false);
        // An absent player sits out of the next hands until they come back.
        t.seats[seat].sittingOut = true;
        _drive(tableId);
    }

    /// @notice Back from sitting out: dealt into the next hand.
    function sitIn(uint256 tableId, uint8 seat) external {
        Table storage t = _table(tableId);
        if (seat >= MAX_SEATS) revert BadSeat();
        Seat storage s = t.seats[seat];
        if (msg.sender != s.owner && msg.sender != s.actor) revert NotSeatOwner();
        s.sittingOut = false;
    }

    /// @notice Pays out cUSDT owed from a cash-out the token refused at the time.
    function withdraw() external {
        uint64 amount = owed[msg.sender];
        if (amount == 0) revert NothingPending();
        owed[msg.sender] = 0;
        chips.confidentialTransfer(msg.sender, _value(amount));
    }


    /// @notice Reveal your own cards from the hand that just ended. mask: 1 first card, 2 second, 3 both.
    function show(uint256 tableId, uint8 seat, uint8 mask) external {
        Table storage t = _table(tableId);
        if (t.stage != Stage.Idle || t.handNo == 0) revert WrongStage(t.stage);
        if (seat >= MAX_SEATS || mask == 0 || mask > 3) revert BadSeat();
        // Only whoever held these cards in that hand may open them, not whoever sits there now.
        HandCrypto.Progress storage pr = _progress[tableId];
        if (msg.sender != pr.owners[seat] && msg.sender != pr.actors[seat]) revert NotSeatOwner();
        if (!_hands[tableId].seats[seat].inHand) revert BadSeat();
        HandCrypto.Secret storage sec = _secret[tableId];
        if (mask & 1 != 0) FHE.makePubliclyDecryptable(sec.hole[seat][0]);
        if (mask & 2 != 0) FHE.makePubliclyDecryptable(sec.hole[seat][1]);
        pr.shown[seat] = true;
        emit Shown(tableId, t.handNo, seat, mask);
    }

    // ================================================================== views

    function getTable(uint256 tableId)
        external
        view
        returns (
            TableConfig memory cfg,
            address creator,
            uint8 button,
            uint32 handNo,
            Stage stage,
            uint64 deadline,
            uint64 idleSince
        )
    {
        Table storage t = _table(tableId);
        return (t.cfg, t.creator, t.button, t.handNo, t.stage, t.deadline, t.idleSince);
    }

    function getSeats(uint256 tableId) external view returns (Seat[6] memory seats) {
        Table storage t = _table(tableId);
        for (uint8 i = 0; i < MAX_SEATS; i++) seats[i] = t.seats[i];
    }

    function getHand(uint256 tableId) external view returns (PokerRules.Hand memory) {
        return _hands[tableId];
    }

    function getBoard(uint256 tableId)
        external
        view
        returns (uint8 dealt, uint8 revealed, uint8[5] memory cards, euint8[5] memory handles, bool runout)
    {
        HandCrypto.Progress storage pr = _progress[tableId];
        HandCrypto.Secret storage sec = _secret[tableId];
        return (pr.boardDealt, pr.boardRevealed, pr.boardClear, sec.board, pr.runout);
    }

    /// @notice Handles of a seat's hole cards: the owner and its session key can decrypt them.
    function holeCards(uint256 tableId, uint8 seat) external view returns (euint8, euint8) {
        HandCrypto.Secret storage sec = _secret[tableId];
        return (sec.hole[seat][0], sec.hole[seat][1]);
    }

    /// @notice Where the current hand stands: the handles the next proof must cover (in order), the
    /// bots of the current decision chain, and which seats have shown their cards.
    function getProgress(uint256 tableId)
        external
        view
        returns (bytes32[] memory pending, uint8[] memory chain, uint8 chainCursor, bool[6] memory shown)
    {
        HandCrypto.Progress storage pr = _progress[tableId];
        return (pr.pending, pr.chainSeats, pr.chainCursor, pr.shown);
    }

    // ================================================================== internals: driving the hand

    /// @dev Runs resumable stages for as long as gas allows.
    function _continue(uint256 tableId) internal {
        Table storage t = _tables[tableId];
        HandCrypto.Secret storage sec = _secret[tableId];
        HandCrypto.Progress storage pr = _progress[tableId];
        PokerRules.Hand storage h = _hands[tableId];
        Stage st = t.stage;
        if (st == Stage.Dealing) {
            address[6] memory owners;
            address[6] memory actors;
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                owners[i] = t.seats[i].owner;
                actors[i] = t.seats[i].actor;
            }
            (bool done, uint8 dealtNow) = HandCrypto.dealHole(sec, pr, h, owners, actors);
            for (uint8 i = 0; i < MAX_SEATS; i++) {
                if (dealtNow & (uint8(1) << i) != 0) {
                    emit HoleDealt(tableId, t.handNo, i, euint8.unwrap(sec.hole[i][0]), euint8.unwrap(sec.hole[i][1]));
                }
            }
            if (!done) return;
            _setStage(tableId, Stage.BotStrength);
            st = Stage.BotStrength;
        }
        if (st == Stage.BotStrength) {
            if (!HandCrypto.computeStrengths(sec, pr, h)) return;
            _setStage(tableId, Stage.Betting);
            _drive(tableId);
        } else if (st == Stage.BotChain) {
            _runChain(tableId);
        } else if (st == Stage.DealingBoard) {
            _dealBoard(tableId);
        } else if (st == Stage.Showdown) {
            (bool scored, uint8 scoredNow) = HandCrypto.scoreContenders(sec, pr, h);
            // Two encrypted scores fill most of one transaction's FHE budget; resolve in the next one.
            if (!scored || scoredNow >= 2) return;
            HandCrypto.resolvePots(sec, pr, h);
            emit ShowdownJudged(tableId, t.handNo, pr.pending);
            _setStage(tableId, Stage.AwaitShowdown);
        }
    }

    /// @dev Decides what happens after the betting state changed.
    function _drive(uint256 tableId) internal {
        Table storage t = _tables[tableId];
        PokerRules.Hand storage h = _hands[tableId];
        HandCrypto.Progress storage pr = _progress[tableId];
        while (true) {
            (uint8 next, bool closed, bool over, bool runout) = RulesLib.nextToAct(h);
            if (over) {
                _settleUncontested(tableId);
                return;
            }
            if (closed) {
                if (h.street == PokerRules.RIVER) {
                    _setStage(tableId, Stage.Showdown);
                    _continue(tableId);
                } else if (runout || !_humanCanAct(h)) {
                    pr.runout = true;
                    _startBoard(tableId, 5);
                } else {
                    RulesLib.advanceStreet(h);
                    _startBoard(tableId, h.street == PokerRules.FLOP ? 3 : pr.boardDealt + 1);
                }
                return;
            }
            if (!h.seats[next].isBot) {
                // A player already sitting out gets no clock: anyone may move them on at once.
                t.deadline = uint64(block.timestamp) + (t.seats[next].sittingOut ? 0 : t.cfg.actionTimeout);
                _setStage(tableId, Stage.Betting);
                return;
            }
            if (!_humanCanAct(h)) {
                // Only bots can still bet: they check or call it down.
                PokerRules.Legal memory l = RulesLib.legalActions(h, next);
                PokerRules.Action a = l.canCheck ? PokerRules.Action.Check : PokerRules.Action.Call;
                RulesLib.applyAction(h, next, a, 0);
                emit Acted(tableId, t.handNo, next, a, 0, true);
                continue;
            }
            HandCrypto.startChain(_secret[tableId], pr, h, next);
            _setStage(tableId, Stage.BotChain);
            _runChain(tableId);
            return;
        }
    }

    function _seatedHuman(Table storage t, address who) internal view returns (bool) {
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            Seat storage s = t.seats[i];
            if (s.status == SeatStatus.Active && !s.isBot && (s.owner == who || s.actor == who)) return true;
        }
        return false;
    }

    function _humanCanAct(PokerRules.Hand storage h) internal view returns (bool) {
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            PokerRules.Seat storage s = h.seats[i];
            if (s.inHand && !s.isBot && !s.folded && !s.allIn) return true;
        }
        return false;
    }

    function _startBoard(uint256 tableId, uint8 target) internal {
        _progress[tableId].boardTarget = target;
        _setStage(tableId, Stage.DealingBoard);
        _dealBoard(tableId);
    }

    function _dealBoard(uint256 tableId) internal {
        HandCrypto.Progress storage pr = _progress[tableId];
        if (!HandCrypto.dealBoard(_secret[tableId], pr)) return;
        emit BoardDealt(tableId, _tables[tableId].handNo, pr.pending);
        _setStage(tableId, Stage.AwaitBoard);
    }

    function _revealBoard(uint256 tableId, bytes calldata cleartexts, bytes calldata proof) internal {
        Table storage t = _table(tableId);
        if (t.stage != Stage.AwaitBoard) revert WrongStage(t.stage);
        HandCrypto.Progress storage pr = _progress[tableId];
        bytes32[] memory handles = pr.pending;
        delete pr.pending;
        _setStage(tableId, Stage.BotStrength); // latch
        FHE.checkSignatures(handles, cleartexts, proof);

        uint8[] memory cards = new uint8[](handles.length);
        for (uint256 k = 0; k < handles.length; k++) {
            uint8 card = uint8(_word(cleartexts, k));
            pr.boardClear[pr.boardRevealed] = card;
            pr.boardRevealed++;
            cards[k] = card;
        }
        emit BoardRevealed(tableId, t.handNo, cards);

        if (pr.runout) {
            if (pr.boardRevealed == 5) {
                _setStage(tableId, Stage.Showdown);
                _continue(tableId);
            }
            return;
        }
        pr.strengthDone = 0;
        _continue(tableId);
    }

    function _runChain(uint256 tableId) internal {
        if (!HandCrypto.runChain(_secret[tableId], _progress[tableId], _hands[tableId])) return;
        emit BotsDecided(tableId, _tables[tableId].handNo, _progress[tableId].chainSeats, _progress[tableId].pending);
        _setStage(tableId, Stage.AwaitBots);
    }

    /// @dev Replays decrypted bot decisions through the plaintext rules, which stay the authority on
    /// chips. A decision the rules would not accept is softened (raise to call, call to check, check
    /// to fold) rather than allowed to stall the table.
    function _applyBots(uint256 tableId, bytes calldata cleartexts, bytes calldata proof) internal {
        Table storage t = _table(tableId);
        if (t.stage != Stage.AwaitBots) revert WrongStage(t.stage);
        HandCrypto.Progress storage pr = _progress[tableId];
        PokerRules.Hand storage h = _hands[tableId];
        bytes32[] memory handles = pr.pending;
        delete pr.pending;
        _setStage(tableId, Stage.Betting); // latch
        FHE.checkSignatures(handles, cleartexts, proof);

        uint8[] memory seats = pr.chainSeats;
        for (uint256 k = 0; k < seats.length; k++) {
            uint8 code = uint8(_word(cleartexts, 2 * k));
            if (code == BotBrain.SKIP) continue;
            uint8 seat = seats[k];
            if (h.toAct != seat) break;
            uint32 raiseTo = uint32(_word(cleartexts, 2 * k + 1));
            PokerRules.Legal memory l = RulesLib.legalActions(h, seat);
            PokerRules.Action a;
            if (code == BotBrain.RAISE && l.canRaise) {
                a = PokerRules.Action.Raise;
                if (raiseTo < l.minRaiseTo) raiseTo = l.minRaiseTo;
                if (raiseTo > l.maxRaiseTo) raiseTo = l.maxRaiseTo;
            } else if ((code == BotBrain.RAISE || code == BotBrain.CALL) && l.canCall) {
                a = PokerRules.Action.Call;
            } else if (code != BotBrain.FOLD && l.canCheck) {
                a = PokerRules.Action.Check;
            } else {
                a = PokerRules.Action.Fold;
            }
            if (a != PokerRules.Action.Raise) raiseTo = 0;
            RulesLib.applyAction(h, seat, a, raiseTo);
            emit Acted(tableId, t.handNo, seat, a, raiseTo, true);
        }
        _drive(tableId);
    }

    // ------------------------------------------------------------------ settlement

    function _settleUncontested(uint256 tableId) internal {
        PokerRules.Hand storage h = _hands[tableId];
        uint8 winner = RulesLib.uncontestedWinner(h);
        uint32[6] memory payout;
        uint32 pot = HandCrypto.pot(h);
        payout[winner] = pot;
        _finishHand(tableId, payout, false);
    }

    function _finishHand(uint256 tableId, uint32[6] memory payout, bool showdown) internal {
        Table storage t = _tables[tableId];
        PokerRules.Hand storage h = _hands[tableId];
        for (uint8 i = 0; i < MAX_SEATS; i++) {
            if (h.seats[i].inHand) t.seats[i].stack = h.seats[i].stack + payout[i];
        }
        _setStage(tableId, Stage.Idle);
        emit HandSettled(tableId, t.handNo, payout, _progress[tableId].shown, showdown);

        for (uint8 i = 0; i < MAX_SEATS; i++) {
            Seat storage s = t.seats[i];
            if (s.status != SeatStatus.Active) continue;
            if (s.isBot) {
                if (s.stack < t.cfg.bigBlind) _rebuyBot(tableId, i);
            } else if (s.leaving || s.stack == 0) {
                _cashOut(tableId, i);
            }
        }
    }

    function _rebuyBot(uint256 tableId, uint8 seat) internal {
        Table storage t = _tables[tableId];
        Seat storage s = t.seats[seat];
        uint32 top = t.cfg.maxBuyIn - s.stack;
        if (houseChips >= top) {
            houseChips -= top;
            s.stack = t.cfg.maxBuyIn;
        } else {
            houseChips += s.stack;
            _clearSeat(s);
            emit SeatFreed(tableId, seat);
        }
    }

    function _cashOut(uint256 tableId, uint8 seat) internal {
        Seat storage s = _tables[tableId].seats[seat];
        address owner = s.owner;
        uint32 amount = s.stack;
        _clearSeat(s);
        if (amount > 0) {
            euint64 value = _value(amount);
            // If the token refuses the transfer (paused, blocked address), the chips stay owed instead
            // of holding up the whole table.
            try chips.confidentialTransfer(owner, value) {}
            catch {
                owed[owner] += amount;
            }
        }
        emit CashedOut(tableId, seat, owner, amount);
        emit SeatFreed(tableId, seat);
    }

    // ------------------------------------------------------------------ helpers

    /// @dev A chip amount as an encrypted cUSDT value the token may move for this transaction.
    function _value(uint64 chipsAmount) internal returns (euint64 value) {
        value = FHE.asEuint64(chipsAmount * CHIP_UNIT);
        FHE.allowTransient(value, address(chips));
    }

    function _table(uint256 tableId) internal view returns (Table storage t) {
        if (tableId == 0 || tableId > tableCount) revert NoSuchTable();
        t = _tables[tableId];
    }

    function _setStage(uint256 tableId, Stage st) internal {
        Table storage t = _tables[tableId];
        if (t.stage == st) return;
        t.stage = st;
        if (st == Stage.Idle) t.idleSince = uint64(block.timestamp);
        emit StageChanged(tableId, t.handNo, st);
    }

    function _clearSeat(Seat storage s) internal {
        s.status = SeatStatus.Empty;
        s.isBot = false;
        s.leaving = false;
        s.sittingOut = false;
        s.owner = address(0);
        s.actor = address(0);
        s.stack = 0;
        s.pendingBuyIn = 0;
    }

    /// @dev The k-th 32-byte word of an ABI-encoded list of static values.
    function _word(bytes calldata data, uint256 k) internal pure returns (uint256) {
        return uint256(bytes32(data[32 * k:32 * k + 32]));
    }
}
