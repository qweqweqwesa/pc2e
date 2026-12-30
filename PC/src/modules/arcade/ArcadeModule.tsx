import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { ArcadeStore } from "../../lib/arcade/storage";
import { validStack, type Stack } from "../../lib/arcade/stack";
import { validSnake, type Snake } from "../../lib/arcade/snake";
import { BlockGame } from "./BlockGames";
import { BreakoutGame } from "./BreakoutGame";
import { MemoryGame } from "./MemoryGame";
import "./arcade.css";
type Game = "stack" | "snake" | "breakout";
interface Profile {
  version: 1;
  bestStack: number;
  bestSnake: number;
  stack?: Stack;
  snake?: Snake;
  plays: Partial<Record<Game, { count: number; last: number }>>;
}
const fresh = (): Profile => ({
  version: 1,
  bestStack: 0,
  bestSnake: 0,
  plays: {},
});
const games: { id: Game; title: string; subtitle: string }[] = [
  {
    id: "stack",
    title: "테트리스",
    subtitle: "낙하하는 블록을 쌓고 줄을 완성하세요",
  },
  { id: "breakout", title: "벽돌깨기", subtitle: "패들을 움직여 벽돌을 모두 깨세요" },
  {
    id: "snake",
    title: "스네이크",
    subtitle: "먹이를 모으며 길어지는 스네이크",
  },
];
function validate(p: Profile) {
  if (
    !p ||
    p.version !== 1 ||
    !Number.isFinite(p.bestStack) ||
    p.bestStack < 0 ||
    !Number.isFinite(p.bestSnake) ||
    p.bestSnake < 0 ||
    !p.plays ||
    (p.stack && !validStack(p.stack)) ||
    (p.snake && !validSnake(p.snake))
  )
    throw Error(
      "게임 저장 정보가 손상되었거나 지원하지 않는 형식입니다. 기존 기록을 덮어쓰지 않았습니다.",
    );
  return p;
}
export function ArcadeModule() {
  const [store] = useState(() => new ArcadeStore<Profile>("profile", fresh()));
  const [profile, setProfile] = useState<Profile>(fresh),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [game, setGame] = useState<Game | "memory" | null>(null),
    [busy, setBusy] = useState(false);
  const load = async () => {
    setError("");
    try {
      const data = validate(await store.load());
      setProfile(data);
      setReady(true);
    } catch (e) {
      setError(String(e));
    }
  };
  useEffect(() => {
    void load();
  }, [store]);
  const update = async (fn: (p: Profile) => Profile) => {
    const p = await store.update(fn);
    setProfile(p);
    return p;
  };
  const launch = async (id: Game) => {
    if (busy || !ready) return;
    setBusy(true);
    try {
      await update((p) => ({
        ...p,
        plays: {
          ...p.plays,
          [id]: { count: (p.plays[id]?.count ?? 0) + 1, last: Date.now() },
        },
      }));
      setGame(id);
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (s: Stack | Snake) =>
    update((p) =>
      "board" in s
        ? { ...p, stack: s, bestStack: Math.max(p.bestStack, s.score) }
        : { ...p, snake: s, bestSnake: Math.max(p.bestSnake, s.score) },
    );
  return (
    <main className="module-pane arcade-module">
      {!game && <header className="module-header">
        <div>
          <h1>아케이드</h1>
          <p>작은 게임, 나만의 기록</p>
        </div>
      </header>}
      <div className={game && ["stack", "snake", "breakout"].includes(game) ? "arcade-play-area" : "arcade-scroll"}>
        {!ready ? (
          <div className="arcade-empty">
            {error ? (
              <>
                <p role="alert">{error}</p>
                <button className="secondary" onClick={() => void load()}>
                  다시 읽기
                </button>
              </>
            ) : (
              <p role="status">게임 기록을 읽는 중…</p>
            )}
          </div>
        ) : game === "stack" || game === "snake" ? (
          <BlockGame
            key={game}
            kind={game}
            saved={profile[game]}
            best={game === "stack" ? profile.bestStack : profile.bestSnake}
            save={save}
            back={() => setGame(null)}
          />
        ) : game === "breakout" ? (
          <BreakoutGame back={() => setGame(null)} />
        ) : game === "memory" ? (
          <>
            <button className="secondary" onClick={() => setGame(null)}>
              <Icon name="back" />
              게임 목록
            </button>
            <MemoryGame />
          </>
        ) : (
          <>
            <div className="arcade-game-list">
              {games.map((g, i) => (
                <button
                  className="arcade-game-row"
                  key={g.id}
                  disabled={busy}
                  onClick={() => void launch(g.id)}
                >
                  <span className={`arcade-game-glyph arcade-glyph-${g.id}`}>
                    <Icon
                      name="game"
                      scale="artwork"
                    />
                  </span>
                  <span className="arcade-game-copy">
                    <strong>{g.title}</strong>
                    <small>{g.subtitle}</small>
                    <small className="game-history">{profile.plays[g.id]?.last
                      ? "최근 플레이 · "+new Date(profile.plays[g.id]!.last).toLocaleDateString("ko-KR")
                      : "처음 플레이"}</small>
                  </span>
                  <Icon name="forward" />
                </button>
              ))}
            </div>
            <details className="arcade-records">
              <summary>플레이 기록</summary>
              <dl>
                <div>
                  <dt>테트리스 최고 점수</dt>
                  <dd>{profile.bestStack.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>스네이크 최고 점수</dt>
                  <dd>{profile.bestSnake.toLocaleString()}</dd>
                </div>
              </dl>
              {games.map((g) => (
                <p key={g.id}>
                  {g.title} · {profile.plays[g.id]?.count ?? 0}회 열기
                  {profile.plays[g.id]?.last
                    ? " · " +
                      new Date(profile.plays[g.id]!.last).toLocaleString()
                    : ""}
                </p>
              ))}
            </details>
            <details className="arcade-records">
              <summary>보너스 게임</summary>
              <button className="secondary" onClick={() => setGame("memory")}>
                카드 짝 맞추기
              </button>
            </details>
            <p className="arcade-help">
              키보드 · 화면 버튼 · 표준 게임패드 지원. 다른 창으로 전환하면
              게임이 일시 정지됩니다.
            </p>
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </main>
  );
}
