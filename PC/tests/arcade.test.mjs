import test from "node:test";
import assert from "node:assert/strict";
import {
  newStack,
  stackStep,
  ghostY,
  hits,
  validStack,
  pieces,
  shapes,
} from "../src/lib/arcade/stack.ts";
import {
  newSnake,
  moveSnake,
  turnSnake,
  foodFor,
  validSnake,
} from "../src/lib/arcade/snake.ts";
test("stack: seven bag covers all pieces, hard drop locks, original remains immutable", () => {
  let s = newStack(() => 0.3);
  assert.equal(new Set([s.piece, ...s.next.slice(0, 6)]).size, 7);
  const before = JSON.stringify(s),
    drop = ghostY(s);
  assert.ok(drop > 0);
  const next = stackStep(s, "hard", 16, () => 0.3);
  assert.equal(JSON.stringify(s), before);
  assert.equal(next.board.flat().filter(Boolean).length, 4);
  assert.ok(next.score > 0);
  assert.ok(validStack(next));
});
test("stack: hold once per piece; four rotations restore; boundaries block", () => {
  let s = newStack(() => 0.3);
  const p = s.piece;
  s = stackStep(s, "hold");
  assert.equal(s.hold, p);
  assert.equal(stackStep(s, "hold"), s);
  let n = s;
  for (let i = 0; i < 4; i++) n = stackStep(n, "rotate");
  assert.deepEqual(n.matrix, s.matrix);
  n = stackStep(stackStep(s, "rotate"), "ccw");
  assert.deepEqual(n.matrix, s.matrix);
  for (let i = 0; i < 30; i++) s = stackStep(s, "left");
  assert.ok(!hits(s));
  assert.ok(hits(s, s.x - 1));
});
test("stack: line clear scores and new piece top-out is detected", () => {
  let s = newStack(() => 0.3);
  s = { ...s, piece: "I", matrix: shapes.I, x: 3, y: 18 };
  s.board[19] = [1, 1, 1, 0, 0, 0, 0, 1, 1, 1];
  const n = stackStep(s, "hard");
  assert.equal(n.lines, 1);
  assert.equal(n.board.flat().filter(Boolean).length, 0);
  assert.equal(n.score, 100);
  s = newStack(() => 0.3);
  s.board[0] = [0, 0, 0, 1, 1, 1, 1, 0, 0, 0];
  s.board[1] = [0, 0, 0, 1, 1, 1, 1, 0, 0, 0];
  s.board[19][0] = 2;
  s.x = 0;
  s.y = 16;
  const over = stackStep(s, "hard");
  assert.equal(over.over, true);
});
test("stack: gravity clamps long background gaps; corrupted saves rejected", () => {
  const s = newStack(() => 0.3);
  const n = stackStep(s, "tick", 100000);
  assert.ok(n.y <= s.y + 1);
  assert.equal(validStack({ ...s, board: [[0]] }), false);
  assert.equal(validStack({ ...s, x: 100 }), false);
});
test("snake: no reverse or double turn, food avoids body, tail cell can vacate", () => {
  let s = newSnake(() => 0);
  assert.equal(turnSnake(s, "left"), s);
  s = turnSnake(s, "up");
  assert.equal(turnSnake(s, "left"), s);
  s = moveSnake(s);
  assert.equal(s.direction, "up");
  assert.equal(s.turned, false);
  const tail = {
    ...newSnake(),
    body: [21, 22, 42, 41],
    direction: "left",
    pending: "down",
    turned: true,
    food: 0,
  };
  assert.deepEqual(moveSnake(tail).body, [41, 21, 22, 42]);
  assert.equal(
    foodFor([0, 1, 2], () => 0),
    3,
  );
  assert.ok(validSnake(newSnake()));
});
test("snake: collision and food growth score; full board has no food", () => {
  let s = { ...newSnake(), food: 211 };
  s = moveSnake(s);
  assert.equal(s.score, 10);
  assert.equal(s.body.length, 4);
  assert.ok(!s.body.includes(s.food));
  s = { ...s, body: [19, 18, 17], direction: "right", pending: "right" };
  assert.equal(moveSnake(s).over, true);
  assert.equal(foodFor(Array.from({ length: 400 }, (_, i) => i)), -1);
  assert.equal(validSnake({ ...s, body: [1, 1, 2] }), false);
});
