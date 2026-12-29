export type Piece = "I" | "O" | "T" | "S" | "Z" | "J" | "L";
export const shapes: Record<Piece, number[][]> = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};
export const pieces = Object.keys(shapes) as Piece[];
export interface Stack {
  board: number[][];
  piece: Piece;
  matrix: number[][];
  x: number;
  y: number;
  next: Piece[];
  hold: Piece | null;
  held: boolean;
  score: number;
  lines: number;
  over: boolean;
  fall: number;
  lock: number;
  resets: number;
}
function bag(r: () => number) {
  const a = [...pieces];
  for (let i = 6; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function newStack(r = Math.random): Stack {
  const q = bag(r);
  const piece = q.shift()!;
  return {
    board: Array.from({ length: 20 }, () => Array(10).fill(0)),
    piece,
    matrix: shapes[piece],
    x: 3,
    y: 0,
    next: [...q, ...bag(r)],
    hold: null,
    held: false,
    score: 0,
    lines: 0,
    over: false,
    fall: 0,
    lock: 0,
    resets: 0,
  };
}
export function hits(s: Stack, x = s.x, y = s.y, m = s.matrix) {
  return m.some((row, dy) =>
    row.some(
      (v, dx) =>
        v &&
        (x + dx < 0 ||
          x + dx >= 10 ||
          y + dy >= 20 ||
          (y + dy >= 0 && s.board[y + dy][x + dx])),
    ),
  );
}
export function ghostY(s: Stack) {
  let y = s.y;
  while (!hits(s, s.x, y + 1)) y++;
  return y;
}
function spawn(s: Stack, p: Piece) {
  s.piece = p;
  s.matrix = shapes[p];
  s.x = p === "O" ? 4 : 3;
  s.y = 0;
  s.fall = 0;
  s.lock = 0;
  s.resets = 0;
  s.over = hits(s);
}
function settle(s: Stack, r: () => number) {
  s.board = s.board.map((a) => [...a]);
  s.matrix.forEach((row, dy) =>
    row.forEach((v, dx) => {
      if (v && s.y + dy >= 0)
        s.board[s.y + dy][s.x + dx] = pieces.indexOf(s.piece) + 1;
    }),
  );
  const old = s.board.length;
  s.board = s.board.filter((row) => row.some((v) => !v));
  const n = old - s.board.length;
  s.score += [0, 100, 300, 500, 800][n] * (1 + Math.floor(s.lines / 10));
  s.lines += n;
  while (s.board.length < 20) s.board.unshift(Array(10).fill(0));
  if (s.next.length < 8) s.next = [...s.next, ...bag(r)];
  const p = s.next[0];
  s.next = s.next.slice(1);
  s.held = false;
  spawn(s, p);
}
export type StackAction =
  "left" | "right" | "down" | "rotate" | "ccw" | "hard" | "hold" | "tick";
export function stackStep(
  state: Stack,
  action: StackAction,
  dt = 16,
  r = Math.random,
): Stack {
  if (state.over) return state;
  const s = { ...state };
  if (action === "hard") {
    const y = ghostY(s);
    s.score += (y - s.y) * 2;
    s.y = y;
    settle(s, r);
    return s;
  }
  if (action === "hold") {
    if (s.held) return state;
    const p = s.hold;
    s.hold = s.piece;
    if (p) spawn(s, p);
    else {
      const n = s.next[0];
      s.next = s.next.slice(1);
      if (s.next.length < 8) s.next = [...s.next, ...bag(r)];
      spawn(s, n);
    }
    s.held = true;
    return s;
  }
  if (action === "tick") {
    s.fall += Math.min(100, dt);
    const speed = Math.max(65, 800 * Math.pow(0.8, Math.floor(s.lines / 10)));
    if (s.fall >= speed) {
      s.fall -= speed;
      if (!hits(s, s.x, s.y + 1)) {
        s.y++;
        s.lock = 0;
      }
    }
    if (hits(s, s.x, s.y + 1)) {
      s.lock += Math.min(100, dt);
      if (s.lock >= 500) settle(s, r);
    }
    return s;
  }
  if (action === "left" || action === "right") {
    const x = s.x + (action === "left" ? -1 : 1);
    if (!hits(s, x)) {
      s.x = x;
      if (s.resets < 15) {
        s.lock = 0;
        s.resets++;
      }
    }
  }
  if (action === "down" && !hits(s, s.x, s.y + 1)) {
    s.y++;
    s.score++;
    s.lock = 0;
  }
  if (action === "rotate" || action === "ccw") {
    let m = s.matrix[0].map((_, i) => s.matrix.map((row) => row[i]).reverse());
    if (action === "ccw") m = m.reverse().map((row) => row.reverse());
    for (const dx of [0, -1, 1, -2, 2])
      if (!hits(s, s.x + dx, s.y, m)) {
        s.matrix = m;
        s.x += dx;
        if (s.resets < 15) {
          s.lock = 0;
          s.resets++;
        }
        break;
      }
  }
  return s;
}
export function validStack(v: unknown): v is Stack {
  const s = v as Stack;
  return (
    !!s &&
    Array.isArray(s.board) &&
    s.board.length === 20 &&
    s.board.every(
      (r) =>
        Array.isArray(r) &&
        r.length === 10 &&
        r.every((n) => Number.isInteger(n) && n >= 0 && n <= 7),
    ) &&
    pieces.includes(s.piece) &&
    Array.isArray(s.next) &&
    s.next.length >= 1 &&
    s.next.length <= 21 &&
    s.next.every((p) => pieces.includes(p)) &&
    Array.isArray(s.matrix) &&
    s.matrix.length >= 2 &&
    s.matrix.length <= 4 &&
    s.matrix.every(
      (r) =>
        Array.isArray(r) &&
        r.length === s.matrix.length &&
        r.every((n) => n === 0 || n === 1),
    ) &&
    Number.isInteger(s.x) &&
    s.x >= -4 &&
    s.x < 10 &&
    Number.isInteger(s.y) &&
    s.y >= 0 &&
    s.y < 20 &&
    Number.isFinite(s.score) &&
    s.score >= 0 &&
    Number.isFinite(s.lines) &&
    s.lines >= 0 &&
    Number.isInteger(s.score) &&
    Number.isInteger(s.lines) &&
    typeof s.over === "boolean" &&
    typeof s.held === "boolean" &&
    (s.hold === null || pieces.includes(s.hold)) &&
    [s.fall, s.lock, s.resets].every((n) => Number.isFinite(n) && n >= 0) &&
    (s.over || !hits(s))
  );
}
