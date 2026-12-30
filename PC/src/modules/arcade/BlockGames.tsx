import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import {
  ghostY,
  newStack,
  pieces,
  shapes,
  stackStep,
  validStack,
  type Stack,
  type StackAction,
} from "../../lib/arcade/stack";
import {
  newSnake,
  moveSnake,
  turnSnake,
  validSnake,
  type Snake,
} from "../../lib/arcade/snake";
import { Pad, useArcadeInput, type Control } from "./Controls";
const colors = [
  "#000",
  "#67d7ec",
  "#f1d568",
  "#bb9ef4",
  "#87d7a0",
  "#f68d97",
  "#8eacfa",
  "#f4b97b",
];
export function BlockGame({
  kind,
  saved,
  best,
  save,
  back,
}: {
  kind: "stack" | "snake";
  saved: unknown;
  best: number;
  save: (state: Stack | Snake) => Promise<unknown>;
  back: () => void;
}) {
  const [state, setState] = useState<Stack | Snake>(() =>
    kind === "stack"
      ? validStack(saved)
        ? saved
        : newStack()
      : validSnake(saved)
        ? saved
        : newSnake(),
  );
  const current = useRef(state);
  current.current = state;
  const [running, setRunning] = useState(false),
    [error, setError] = useState("");
  const active = useRef(false);
  active.current = running;
  const canvas = useRef<HTMLCanvasElement>(null),
    consoleRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef(save);
  saveRef.current = save;
  const checkpoint = async () => {
    try {
      await saveRef.current(current.current);
      setError("");
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  };
  const pause = () => {
    setRunning(false);
    active.current = false;
    return checkpoint();
  };
  const press = (c: Control, down: boolean) => {
    if (!down) return;
    if (c === "start") {
      if (active.current) pause();
      else if (!current.current.over) {
        setRunning(true);
        active.current = true;
      }
      return;
    }
    if (!active.current) return;
    setState((old) => {
      if (kind === "snake")
        return ["up", "down", "left", "right"].includes(c)
          ? turnSnake(old as Snake, c as "up")
          : old;
      const actions: Partial<Record<Control, StackAction>> = {
        left: "left",
        right: "right",
        down: "down",
        up: "rotate",
        a: "rotate",
        b: "ccw",
        l: "hold",
        r: "hard",
        select: "hard",
      };
      return actions[c] ? stackStep(old as Stack, actions[c]!) : old;
    });
  };
  const input = useArcadeInput(true, press, pause, kind === "stack");
  useEffect(() => {
    if (!running) return;
    let raf = 0,
      last = performance.now(),
      snakeTime = 0;
    const tick = (now: number) => {
      const dt = Math.min(80, now - last);
      last = now;
      if (!active.current) return;
      setState((s) => {
        if (s.over) return s;
        if (kind === "stack") return stackStep(s as Stack, "tick", dt);
        snakeTime += dt;
        const speed = Math.max(65, 170 - (s as Snake).score * 0.65);
        if (snakeTime < speed) return s;
        snakeTime -= speed;
        return moveSnake(s as Snake);
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, kind]);
  useEffect(() => {
    if (state.over) {
      setRunning(false);
      checkpoint();
    }
  }, [state.over]);
  useEffect(() => {
    const t = setInterval(() => {
      if (active.current) checkpoint();
    }, 3000);
    return () => {
      clearInterval(t);
      void saveRef.current(current.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    const c = canvas.current!,
      ctx = c.getContext("2d")!;
    ctx.fillStyle = "#101214";
    ctx.fillRect(0, 0, c.width, c.height);
    if (kind === "stack") {
      const s = state as Stack,
        unit = 24;
      const cell = (x: number, y: number, color: string, alpha = 1) => {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.fillRect(x * unit + 1, y * unit + 1, unit - 2, unit - 2);
        ctx.globalAlpha = 1;
      };
      s.board.forEach((r, y) =>
        r.forEach((v, x) => {
          if (v) cell(x, y, colors[v]);
        }),
      );
      s.matrix.forEach((r, y) =>
        r.forEach((v, x) => {
          if (v) {
            cell(
              s.x + x,
              ghostY(s) + y,
              colors[pieces.indexOf(s.piece) + 1],
              0.18,
            );
            cell(s.x + x, s.y + y, colors[pieces.indexOf(s.piece) + 1]);
          }
        }),
      );
    } else {
      const s = state as Snake,
        unit = 20;
      ctx.strokeStyle = "#1c2426";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 20; i++) {
        ctx.beginPath();
        ctx.moveTo(i * unit, 0);
        ctx.lineTo(i * unit, 400);
        ctx.moveTo(0, i * unit);
        ctx.lineTo(400, i * unit);
        ctx.stroke();
      }
      if (s.food >= 0) {
        ctx.fillStyle = "#f79b9f";
        ctx.beginPath();
        ctx.arc(
          (s.food % 20) * unit + 10,
          Math.floor(s.food / 20) * unit + 10,
          6,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      s.body.forEach((v, i) => {
        ctx.fillStyle = i ? "#68bcb2" : "#c1f2d7";
        ctx.fillRect(
          (v % 20) * unit + 1,
          Math.floor(v / 20) * unit + 1,
          18,
          18,
        );
      });
    }
  }, [state, kind]);
  return (
    <div className="arcade-game" ref={consoleRef}>
      <header className="arcade-toolbar">
        <button
          className="icon-button"
          aria-label="게임 목록"
          onClick={async () => {
            if (await pause()) back();
          }}
        >
          <Icon name="back" />
        </button>
        <h2>{kind === "stack" ? "테트리스" : "스네이크"}</h2>
        <button
          className="secondary"
          disabled={state.over}
          onClick={() => press("start", true)}
        >
          <Icon name={running ? "pause" : "play"} />
          {running ? "일시 정지" : "시작"}
        </button>
        <button
          className="secondary"
          onClick={() => {
            pause();
            setState(kind === "stack" ? newStack() : newSnake());
          }}
        >
          새 게임
        </button>
        <button
          className="icon-button"
          aria-label="전체 화면"
          onClick={() => {
            void (
              document.fullscreenElement
                ? document.exitFullscreen()
                : consoleRef.current!.requestFullscreen()
            ).catch((e) => setError(String(e)));
          }}
        >
          <Icon name="window" />
        </button>
      </header>
      <div className="arcade-hud">
        <span>
          점수 <strong>{state.score.toLocaleString()}</strong>
        </span>
        <span>
          최고 <strong>{Math.max(best, state.score).toLocaleString()}</strong>
        </span>
        {kind === "stack" && (
          <span>
            레벨 {1 + Math.floor((state as Stack).lines / 10)} ·{" "}
            {(state as Stack).lines}줄
          </span>
        )}
      </div>
      <div className="arcade-board-wrap">
        <div className="arcade-board">
          <canvas
            ref={canvas}
            width={kind === "stack" ? 240 : 400}
            height={kind === "stack" ? 480 : 400}
            aria-label={
              kind === "stack" ? "블록 게임 화면" : "스네이크 게임 화면"
            }
          />
          {!running && (
            <div className="arcade-overlay">
              <strong>
                {state.over
                  ? "won" in state && state.won
                    ? "모든 칸을 채웠어요"
                    : "게임 종료"
                  : "일시 정지"}
              </strong>
              <p>
                {state.over
                  ? `${state.score.toLocaleString()}점`
                  : "Start 또는 Enter로 시작"}
              </p>
            </div>
          )}
        </div>
        {kind === "stack" && (
          <aside className="arcade-stack-next">
            <p>보관</p>
            <MiniPiece piece={(state as Stack).hold} />
            <p>다음</p>
            {(state as Stack).next.slice(0, 4).map((p, i) => (
              <MiniPiece key={i} piece={p} />
            ))}
          </aside>
        )}
      </div>
      <Pad input={input} shoulders={kind === "stack"} />
      <p className="arcade-help">
        {kind === "stack"
          ? "방향키 이동 · ↑/X 회전 · Z 반대 회전 · C/A 보관 · S/Select 즉시 놓기"
          : "방향키 이동 · 먹이를 먹고 벽과 몸을 피하세요."}{" "}
        · Enter 시작/정지 · Esc 일시 정지
      </p>
      {error && (
        <p role="alert">
          저장 실패: {error}{" "}
          <button className="secondary" onClick={checkpoint}>
            다시 저장
          </button>
        </p>
      )}
    </div>
  );
}
function MiniPiece({ piece }: { piece: Stack["hold"] }) {
  return (
    <div className="arcade-piece">
      {piece ? (
        shapes[piece].map((row, y) => (
          <div key={y}>
            {row.map((v, x) => (
              <i
                key={x}
                style={{
                  background: v
                    ? colors[pieces.indexOf(piece) + 1]
                    : "transparent",
                }}
              />
            ))}
          </div>
        ))
      ) : (
        <span>—</span>
      )}
    </div>
  );
}
