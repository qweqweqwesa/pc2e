export function calculateNote(expression: string): number {
  if (expression.length > 200) throw Error("수식이 너무 깁니다.");
  const tokens =
    expression.match(
      /\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+|sqrt|sin|cos|tan|abs|pi|e|[()+\-*/^%]/g,
    ) ?? [];
  if (tokens.join("") !== expression.replace(/\s/g, ""))
    throw Error("지원하지 않는 수식입니다.");
  let pos = 0,
    depth = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  function atom(): number {
    if (++depth > 24) throw Error("수식이 너무 복잡합니다.");
    let value: number;
    const token = take();
    if (token === "+" || token === "-")
      value = (token === "-" ? -1 : 1) * power();
    else if (token === "(") {
      value = sum();
      if (take() !== ")") throw Error("괄호를 확인하세요.");
    } else if (["sqrt", "sin", "cos", "tan", "abs"].includes(token)) {
      if (take() !== "(") throw Error("함수 괄호가 필요합니다.");
      const argument = sum();
      if (take() !== ")") throw Error("괄호를 확인하세요.");
      value = {
        sqrt: Math.sqrt,
        sin: Math.sin,
        cos: Math.cos,
        tan: Math.tan,
        abs: Math.abs,
      }[token as "sqrt"](argument);
    } else if (token === "pi") value = Math.PI;
    else if (token === "e") value = Math.E;
    else {
      value = Number(token);
      if (token === undefined || !Number.isFinite(value))
        throw Error("숫자를 확인하세요.");
    }
    depth--;
    return value;
  }
  function power(): number {
    let value = atom();
    if (peek() === "^") {
      take();
      value = value ** power();
    }
    return value;
  }
  function product(): number {
    let value = power();
    while (["*", "/", "%"].includes(peek())) {
      const op = take(),
        right = power();
      value =
        op === "*" ? value * right : op === "/" ? value / right : value % right;
    }
    return value;
  }
  function sum(): number {
    let value = product();
    while (["+", "-"].includes(peek())) {
      const op = take(),
        right = product();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  }
  const result = sum();
  if (pos !== tokens.length || !Number.isFinite(result))
    throw Error("계산할 수 없는 수식입니다.");
  return Number(result.toPrecision(12));
}
