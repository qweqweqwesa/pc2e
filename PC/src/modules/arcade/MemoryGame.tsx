import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
const cardSymbols = [
  "music",
  "star",
  "folder",
  "safari",
  "calendar",
  "game",
] as const;
function shuffleCards() {
  const deck = [...cardSymbols, ...cardSymbols];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
export function MemoryGame() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const [deck, setDeck] = useState(() => shuffleCards());
  const [open, setOpen] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [attempts, setAttempts] = useState(0);
  function flip(i: number) {
    if (open.length === 2 || open.includes(i) || matched.includes(i)) return;
    const next = [...open, i];
    setOpen(next);
    if (next.length === 2) {
      setAttempts((a) => a + 1);
      if (deck[next[0]] === deck[next[1]]) {
        setMatched((m) => [...m, ...next]);
        setOpen([]);
      } else timer.current = setTimeout(() => setOpen([]), 750);
    }
  }
  return (
    <section className="arcade-bonus">
      <header className="module-header">
        <div>
          <h1>카드 짝 맞추기</h1>
          <p>카드 짝 맞추기 · {attempts}번 시도</p>
        </div>
        <button
          className="secondary"
          onClick={() => {
            if (timer.current) clearTimeout(timer.current);
            setDeck(shuffleCards());
            setOpen([]);
            setMatched([]);
            setAttempts(0);
          }}
        >
          다시 시작
        </button>
      </header>
      <div className="arcade-content">
        <h2>
          {matched.length === deck.length
            ? "모든 짝을 찾았어요"
            : "같은 심벌을 찾아보세요"}
        </h2>
        <div className="memory-grid">
          {deck.map((symbol, i) => (
            <button
              key={i}
              aria-label={`카드 ${i + 1}${open.includes(i) || matched.includes(i) ? ` ${symbol}` : ""}`}
              className={`memory-card ${open.includes(i) || matched.includes(i) ? "flipped" : ""} ${matched.includes(i) ? "matched" : ""}`}
              onClick={() => flip(i)}
            >
              <Icon
                name={open.includes(i) || matched.includes(i) ? symbol : "game"}
                scale="artwork"
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
