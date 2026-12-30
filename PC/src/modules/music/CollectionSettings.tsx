import { useState, useRef } from "react";
import {
  useMusicCollections,
  collectionCommand,
  refreshCollections,
} from "../../core/music-collections";
import { SourceFile, type SourceCandidate } from "../../lib/native-source-file";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import type { MusicState } from "../Music";
export function CollectionSettings({
  music,
  onBusy,
}: {
  music: MusicState;
  onBusy: (busy: boolean) => void;
}) {
  const c = useMusicCollections(),
    [name, setName] = useState(""),
    [library, setLibrary] = useState("main"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [files, setFiles] = useState<SourceCandidate[]>([]),
    [folder, setFolder] = useState(""),
    [plan, setPlan] = useState<{
      token: string | null;
      matched: number;
      conflicts: number;
      path: string;
    } | null>(null),
    [missing, setMissing] = useState<{ id: string; status: string }[]>([]);
  const stop = useRef(false);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await fn();
      await refreshCollections();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  async function scan(id: string) {
    setFiles([]);
    setFolder(id);
    const r = await collectionCommand<{
      files: SourceCandidate[];
      alreadyImported: number;
    }>("music_external_scan", { folderId: id });
    setFiles(r.files);
    setMessage(
      `추가할 파일 ${r.files.length}개 · 이미 등록한 파일 ${r.alreadyImported}개`,
    );
  }
  const disabled = busy || music.importing || music.libraryBusy || !isDesktop;
  const byId = new Map(music.tracks.map((t) => [t.id, t]));
  return (
    <fieldset>
      <legend>여러 보관함·외장하드</legend>
      <p>
        보관함마다 여러 폴더를 연결할 수 있습니다. 외부 연결은 음악을 복사하지
        않으며, 표지는 PC에 저장합니다.
      </p>
      <div className="form-row">
        <input
          aria-label="새 음악 보관함 이름"
          placeholder="새 보관함 이름"
          value={name}
          maxLength={120}
          disabled={disabled}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className="secondary"
          disabled={disabled || !name.trim()}
          onClick={() =>
            void run(async () => {
              await collectionCommand("music_collections", {
                action: "create",
                name,
              });
              setName("");
            })
          }
        >
          보관함 만들기
        </button>
      </div>
      <label>
        관리할 보관함
        <select
          aria-label="관리할 음악 보관함"
          value={library}
          disabled={disabled}
          onChange={(e) => {
            setLibrary(e.target.value);
            setFiles([]);
            setPlan(null);
          }}
        >
          {c.collections.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <div className="form-row">
        <button
          className="secondary"
          disabled={disabled}
          onClick={() =>
            void run(async () => {
              await collectionCommand("music_collections", {
                action: "attach",
                id: library,
              });
            })
          }
        >
          음악 폴더 연결… (복사 없음)
        </button>
        <button
          className="secondary"
          disabled={disabled || c.importLibraryId === library}
          onClick={() =>
            void run(async () => {
              await collectionCommand("music_collections", {
                action: "target",
                id: library,
              });
            })
          }
        >
          새로 복사할 음악의 보관함으로 지정
        </button>
      </div>
      <p className="music-help">
        현재 복사 대상 보관함:{" "}
        {c.collections.find((l) => l.id === c.importLibraryId)?.name}. 실제 복사
        위치는 아래 보관 폴더 설정을 사용합니다.
      </p>
      {c.folders
        .filter((f) => f.libraryId === library)
        .map((f) => (
          <div key={f.id}>
            <p>
              {f.path} · {f.connected ? "연결됨" : "폴더 연결 필요"}
            </p>
            <div className="form-row">
              <button
                className="secondary"
                disabled={disabled || !f.connected}
                onClick={() => void run(() => scan(f.id))}
              >
                폴더 재스캔
              </button>
              <button
                className="secondary"
                disabled={disabled}
                onClick={() =>
                  void run(async () => {
                    setPlan(null);
                    setPlan(
                      await collectionCommand("music_folder_reconnect", {
                        folderId: f.id,
                      }),
                    );
                  })
                }
              >
                폴더 다시 연결…
              </button>
            </div>
          </div>
        ))}
      {!!files.length && (
        <div className="form-row">
          <button
            className="primary"
            disabled={disabled}
            onClick={() =>
              void run(async () => {
                stop.current = false;
                await music.importFiles(
                  files.map(
                    (f) => new SourceFile(f, repository.session().epoch),
                  ),
                );
                await scan(folder);
              })
            }
          >
            찾은 음악 모두 등록
          </button>
          {busy && (
            <button
              className="secondary"
              onClick={() => {
                stop.current = true;
                music.cancelImport();
              }}
            >
              현재 곡 처리 후 중지
            </button>
          )}
        </div>
      )}
      {plan && (
        <div>
          <p>
            다시 연결 미리보기: {plan.path}
            <br />
            SHA-256 일치 {plan.matched}곡 · 누락/불일치 {plan.conflicts}곡
          </p>
          <button
            className="primary"
            disabled={disabled || !plan.token || !!plan.conflicts}
            onClick={() =>
              void run(async () => {
                await collectionCommand("music_folder_reconnect", {
                  token: plan.token,
                });
                setPlan(null);
                setMessage(
                  "폴더 연결을 변경했습니다. 곡·플레이리스트·기록은 유지됩니다.",
                );
                await music.reloadLibrary();
              })
            }
          >
            검증한 폴더로 연결 확정
          </button>
          {!!plan.conflicts && (
            <p>
              모든 기존 파일이 일치하는 폴더를 선택하세요. 자동 연결하지
              않았습니다.
            </p>
          )}
        </div>
      )}
      <button
        className="secondary"
        disabled={disabled}
        onClick={() =>
          void run(async () => {
            const r = await collectionCommand<{ id: string; status: string }[]>(
              "music_missing_files",
            );
            setMissing(r.filter((x) => x.status !== "available"));
            setMessage(
              `전체 ${r.length}곡 확인 · 재생 경로 확인 필요 ${r.filter((x) => x.status !== "available").length}곡`,
            );
          })
        }
      >
        전체 보관함 누락 파일 찾기
      </button>
      {!!missing.length && (
        <details open>
          <summary>연결·누락 확인 필요 ({missing.length}곡)</summary>
          <ul>
            {missing.slice(0, 200).map((m) => (
              <li key={m.id}>
                {byId.get(m.id)?.name ?? m.id} ·{" "}
                {{
                  "folder-offline": "폴더 연결 필요",
                  missing: "연결된 폴더에서 파일 없음",
                  unreadable: "접근 불가",
                  unavailable: "저장 위치 확인 필요",
                }[m.status] ?? m.status}
              </li>
            ))}
          </ul>
          {missing.length > 200 && (
            <p>처음 200곡 표시 · 나머지 항목도 검사에 포함했습니다.</p>
          )}
        </details>
      )}
      {music.importing && (
        <p role="status">
          등록 중 {music.importProgress.done} / {music.importProgress.total}곡
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
