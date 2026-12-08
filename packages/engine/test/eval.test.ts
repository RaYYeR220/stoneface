import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HandCategory,
  drawCards,
  maskCategory,
  maskScore,
  parseCards,
  refScore,
  rng,
  scoreCategory,
} from "../src/index.ts";

const s = (labels: string) => refScore(parseCards(labels));

describe("refScore", () => {
  it("orders the categories", () => {
    const ladder = [
      "2c 4d 6h 8s Tc Qd Ah", // high card
      "2c 2d 6h 8s Tc Qd Ah", // pair
      "2c 2d 6h 6s Tc Qd Ah", // two pair
      "2c 2d 2h 8s Tc Qd Ah", // trips
      "4c 5d 6h 7s 8c Qd Ah", // straight
      "2h 4h 6h 8h Th Qd As", // flush
      "2c 2d 2h 8s 8c Qd Ah", // full house
      "2c 2d 2h 2s Tc Qd Ah", // quads
      "4h 5h 6h 7h 8h Qd As", // straight flush
    ];
    for (let i = 0; i < ladder.length; i++) {
      assert.equal(scoreCategory(s(ladder[i])), i, ladder[i]);
      if (i > 0) assert.ok(s(ladder[i]) > s(ladder[i - 1]), ladder[i]);
    }
  });

  it("ranks the wheel below a six-high straight", () => {
    assert.ok(s("Ac 2d 3h 4s 5c 9d Kh") < s("2d 3h 4s 5c 6d 9d Kh"));
    assert.equal(scoreCategory(s("Ac 2d 3h 4s 5c 9d Kh")), HandCategory.Straight);
  });

  it("uses kickers", () => {
    assert.ok(s("Ac Ad Kh 7s 5c 3d 2h") > s("Ac Ad Qh 7s 5c 3d 2h"));
    assert.ok(s("Ah 9h 7h 5h 3h Kc 2d") > s("Ah 9h 7h 5h 2h Kc 3d"));
    assert.ok(s("Kc Kd 9h 9s Ac 3d 2h") > s("Kc Kd 9h 9s Qc 3d 2h"));
    assert.equal(s("Kc Kd 9h 9s Ac 3d 2h"), s("Ks Kh 9c 9d Ad 3c 2s"));
  });

  it("plays the board when the board is best", () => {
    const board = "Ts Js Qs Ks As";
    assert.equal(s(`${board} 2c 3d`), s(`${board} 4h 5h`));
  });
});

describe("maskScore", () => {
  it("matches refScore on targeted boards", () => {
    const cases = [
      "2c 2d 2h 7s 7c Ac Kd", // board full house, hole kickers
      "2c 2d 7h 7s 9c 9d Kd", // three pairs, two on board
      "2c 2d 2h 2s 9c Ad Kd", // quads on board
      "2h 5h 9h Jh Kh Ah 3c", // five-flush board, hole improves it
      "2h 5h 9h Jh Kh 3c 4d", // five-flush board, hole does not
      "Ah 2c 3d 4s 9h 5c Kd", // wheel with a hole five
      "6h 7h 8h 9h Kc 5h Th", // straight flush with both hole cards
      "Ac Kd Qh Js 9c Tc 2d", // broadway via hole ten
      "7c 7d 7h Ks Kc 7s 2d", // quads from hole + board trips
      "3c 3d 9h 9s Qc 3h 9d", // two trips → full house
      "Qs Qd Qh 4s 4c Qc 4d", // quads plus full house possibility
    ];
    for (const c of cases) {
      const cards = parseCards(c);
      assert.equal(maskScore(cards.slice(0, 5), cards[5], cards[6]), refScore(cards), c);
    }
  });

  it("matches refScore on random deals", () => {
    const rand = rng(20261208);
    const N = Number(process.env.EVAL_FUZZ ?? 1_000_000);
    for (let i = 0; i < N; i++) {
      const cards = drawCards(rand, 7);
      const got = maskScore(cards.slice(0, 5), cards[5], cards[6]);
      const want = refScore(cards);
      if (got !== want) assert.fail(`mismatch on ${cards.join(",")}: ${got} vs ${want}`);
    }
  });

  it("maskCategory matches the reference category on 3- to 5-card boards", () => {
    const rand = rng(7);
    for (let i = 0; i < 100_000; i++) {
      const boardLen = 3 + (i % 3);
      const cards = drawCards(rand, boardLen + 2);
      const board = cards.slice(0, boardLen);
      const got = maskCategory(board, cards[boardLen], cards[boardLen + 1]);
      const want = scoreCategory(refScore(cards));
      if (got !== want) assert.fail(`category mismatch on ${cards.join(",")}: ${got} vs ${want}`);
    }
  });
});
