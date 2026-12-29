export type Direction = "up" | "down" | "left" | "right";
export interface Snake {
  body: number[];
  direction: Direction;
  pending: Direction;
  turned: boolean;
  food: number;
  score: number;
  over: boolean;
  won: boolean;
}
export function foodFor(body: number[], r = Math.random) {
  const free = Array.from({ length: 400 }, (_, i) => i).filter(
    (i) => !body.includes(i),
  );
  return free.length ? free[Math.floor(r() * free.length)] : -1;
}
export function newSnake(r = Math.random): Snake {
  const body = [210, 209, 208];
  return {
    body,
    direction: "right",
    pending: "right",
    turned: false,
    food: foodFor(body, r),
    score: 0,
    over: false,
    won: false,
  };
}
const opposite = { up: "down", down: "up", left: "right", right: "left" };
export function turnSnake(s: Snake, d: Direction): Snake {
  if (s.over || s.turned || d === s.direction || d === opposite[s.direction])
    return s;
  return { ...s, pending: d, turned: true };
}
export function moveSnake(s: Snake, r = Math.random): Snake {
  if (s.over) return s;
  const d = s.pending,
    head = s.body[0],
    x = head % 20,
    y = Math.floor(head / 20),
    nx = x + (d === "right" ? 1 : d === "left" ? -1 : 0),
    ny = y + (d === "down" ? 1 : d === "up" ? -1 : 0),
    n = ny * 20 + nx,
    eat = n === s.food;
  const body = eat ? s.body : s.body.slice(0, -1);
  if (nx < 0 || nx >= 20 || ny < 0 || ny >= 20 || body.includes(n))
    return { ...s, over: true };
  const next = [n, ...body],
    won = next.length === 400;
  return {
    ...s,
    body: next,
    direction: d,
    pending: d,
    turned: false,
    food: eat ? foodFor(next, r) : s.food,
    score: s.score + (eat ? 10 : 0),
    over: won,
    won,
  };
}
export function validSnake(v: unknown): v is Snake {
  const s = v as Snake;
  return (
    !!s &&
    Array.isArray(s.body) &&
    s.body.length >= 3 &&
    s.body.length <= 400 &&
    new Set(s.body).size === s.body.length &&
    s.body.every((n) => Number.isInteger(n) && n >= 0 && n < 400) &&
    Object.hasOwn(opposite, s.direction) &&
    Object.hasOwn(opposite, s.pending) &&
    typeof s.over === "boolean" &&
    typeof s.won === "boolean" &&
    typeof s.turned === "boolean" &&
    Number.isInteger(s.score) &&
    s.score >= 0 &&
    (s.food === -1 ||
      (Number.isInteger(s.food) &&
        s.food >= 0 &&
        s.food < 400 &&
        !s.body.includes(s.food)))
  );
}
