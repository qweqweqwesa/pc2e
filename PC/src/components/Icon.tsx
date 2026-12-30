import symbols from "../design/symbols.json";
export type IconName = keyof typeof symbols;
export type IconScale = "control" | "artwork" | "empty";
export function Icon({
  name,
  scale = "control",
  className = "",
}: {
  name: IconName;
  scale?: IconScale;
  className?: string;
}) {
  const symbol = symbols[name];
  return (
    <span
      className={`sf-symbol ${className}`}
      data-symbol-scale={scale}
      data-symbol-name={name}
      aria-hidden="true"
    >
      {String.fromCodePoint(Number(symbol.codepoint))}
    </span>
  );
}
