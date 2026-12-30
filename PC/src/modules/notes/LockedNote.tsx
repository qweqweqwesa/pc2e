import { useEffect, useRef, useState } from "react";
import { repository } from "../../core/repository";
import type { Note } from "../../lib/model";
import { unlockNote } from "../../lib/note-crypto";
import { updateNote } from "../../lib/store";
import { RichBody } from "./RichBody";
export function LockedNote({
  note,
  notice,
}: {
  note: Note;
  notice: (v: string) => void;
}) {
  const [password, setPassword] = useState(""),
    [view, setView] = useState<Note | null>(null),
    [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setView(null);
    setPassword("");
    return () => {
      generation.current++;
    };
  }, [note.id, note.locked?.ciphertext]);
  useEffect(() => {
    const hide = () => {
      generation.current++;
      setView(null);
      setPassword("");
    };
    const timer = setTimeout(hide, 5 * 60 * 1000);
    const visible = () => {
      if (document.hidden) hide();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("blur", hide);
    };
  }, [view]);
  return (
    <main className="editor-pane">
      <article className="note-document">
        <h1>{note.title || "제목 없음"}</h1>
        {!view ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const ticket = ++generation.current,
                epoch = repository.session().epoch;
              setBusy(true);
              void unlockNote(note, password)
                .then((value) => {
                  if (
                    ticket !== generation.current ||
                    epoch !== repository.session().epoch
                  )
                    return;
                  setView(value);
                  setPassword("");
                })
                .catch((error) => {
                  if (ticket === generation.current) notice(String(error));
                })
                .finally(() => setBusy(false));
            }}
          >
            <p>잠긴 메모입니다.</p>
            <input
              type="password"
              aria-label="메모 잠금 암호"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="암호"
            />
            <button disabled={busy} className="primary">
              내용 보기
            </button>
          </form>
        ) : (
          <>
            <div className="form-row">
              <button onClick={() => setView(null)}>다시 잠그기</button>
              <button
                onClick={() => {
                  updateNote(
                    note.id,
                    {
                      body: view.body,
                      bodyDocument: view.bodyDocument ?? null,
                      extra: view.extra,
                      tasks: view.tasks,
                      cover: view.cover ?? "",
                      locked: null,
                    },
                    note,
                  );
                  setView(null);
                }}
              >
                잠금 제거하여 편집
              </button>
            </div>
            <p className="muted">잠금을 유지한 상태에서는 읽기 전용입니다.</p>
            <RichBody
              key={note.id}
              note={view}
              readOnly
              onReady={() => {}}
              onChange={() => {}}
              onLink={() => {}}
              onTableMenu={() => {}}
              notice={notice}
            />
            {view.extra && <p>{view.extra}</p>}
            {view.tasks.map((t) => (
              <p key={t.id}>
                {t.done ? "✓" : "○"} {t.text}
              </p>
            ))}
            {view.cover && <img src={view.cover} alt="메모 표지" />}
          </>
        )}
      </article>
    </main>
  );
}
