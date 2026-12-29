import {thumbnail, ARTWORK_ACCEPT} from "../../lib/music-artwork";
import { AudioConvertPanel } from "./AudioConvertPanel";
import { ActionGroups } from "./ActionGroups";
import { previewActions } from "../../lib/action-runner";
import type { GroupAction } from "../../lib/action-groups";
import { useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Modal } from "../../components/Controls";
import { repository, type StoredRecord } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import {
  TAG_FIELDS,
  fileNameTags,
  tagFileStem,
  runTagAction,
  type TagFields,
  type TagAction,
} from "../../lib/tag-tools";
import { downloadText } from "../../lib/playlist-transfer";
import type { MusicState, Track } from "../Music";
import "./workbench.css";
type Inspection = {
  record: StoredRecord<Track>;
  fingerprint: string;
  fileName: string;
  info: {
    fields: TagFields;
    extended: { format: string; key: string; value: string }[];
    format: string;
    sampleRate: number | null;
    bitDepth: number | null;
    audioBitrate: number | null;
    channels: number | null;
  };
};
type Plan = {
  read: Inspection;
  patch: { fields: Record<string, string | null>; artwork?: string };
  fileStem?: string;
};
type Backup = { id: string; title: string; created: number; status: string };
export function MusicWorkbench({
  music,
  onClose,
}: {
  music: MusicState;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set()),
    [query, setQuery] = useState(""),
    [values, setValues] = useState<TagFields>({}),
    [changed, setChanged] = useState<Set<string>>(new Set()),
    [reads, setReads] = useState<Inspection[]>([]),
    [plans, setPlans] = useState<Plan[]>([]),
    [busy, setBusy] = useState(false),
    [conversionBusy, setConversionBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [backups, setBackups] = useState<Backup[]>([]),
    [art, setArt] = useState<string | undefined>(),
    [template, setTemplate] = useState("%artist% - %title%"),
    [rename, setRename] = useState(false),
    [fromName, setFromName] = useState(false),
    [action, setAction] = useState<TagAction>({ field: "TITLE", kind: "trim" }),
    [doAction, setDoAction] = useState(false),
    [numbering, setNumbering] = useState(false),
    [start, setStart] = useState(1);
  const [groupActions, setGroupActions] = useState<GroupAction[]>([]);
  const cancel = useRef(false),
    cover = useRef<HTMLInputElement>(null);
  const tracks = music.tracks.filter((t) =>
    `${t.name} ${t.artist ?? ""} ${t.album}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  const send = <T,>(command: string, args: object = {}) =>
    invoke<T>(command, { session: repository.session().epoch, ...args });
  function invalidate() {
    setPlans([]);
    setStatus("");
  }
  async function load() {
    if (!selected.size) return;
    setBusy(true);
    setError("");
    setPlans([]);
    cancel.current = false;
    try {
      const out: Inspection[] = [];
      for (const id of selected) {
        if (cancel.current) break;
        out.push(await send<Inspection>("music_tag_inspect", { trackId: id }));
        setStatus(`${out.length}/${selected.size}곡 읽는 중…`);
      }
      setReads(out);
      setValues(
        Object.fromEntries(
          Object.keys(TAG_FIELDS).map((k) => [
            k,
            out.length &&
            out.every(
              (r) => (r.info.fields[k] ?? "") === (out[0].info.fields[k] ?? ""),
            )
              ? (out[0].info.fields[k] ?? "")
              : "",
          ]),
        ),
      );
      setChanged(new Set());
      setArt(undefined);
      setStatus(`${out.length}곡의 파일 태그를 읽었습니다.`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    setError("");
    setBusy(true);
    try {
      if (
        reads.length !== selected.size ||
        reads.some((r) => !selected.has(r.record.id))
      )
        throw Error("선택한 곡의 태그를 먼저 읽으세요.");
      if (reads.length > 500) throw Error("한 번에 500곡까지 편집합니다.");
      const initial = reads.map((read, i) => {
        let fields = { ...read.info.fields };
        if (fromName)
          fields = { ...fields, ...fileNameTags(read.fileName, template) };
        for (const k of changed) fields[k] = values[k] ?? "";
        if (doAction) fields = runTagAction(fields, action);
        if (numbering) fields.TRACKNUMBER = String(start + i);
        return fields;
      });
      const results = groupActions.length
        ? await previewActions(initial, groupActions)
        : initial;
      const out = reads.map((read, i) => {
        const fields = results[i],
          patch: Plan["patch"] = { fields: {} };
        for (const k of Object.keys(TAG_FIELDS))
          if ((fields[k] ?? "") !== (read.info.fields[k] ?? ""))
            patch.fields[k] = fields[k] || null;
        if (art !== undefined) patch.artwork = art;
        return {
          read,
          patch,
          fileStem: rename ? tagFileStem(fields, template) : undefined,
        };
      });
      setPlans(out);
      setStatus("미리보기 내용을 확인한 뒤 파일에 저장하세요.");
    } catch (e) {
      setPlans([]);
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    setError("");
    cancel.current = false;
    music.pause();
    let done = 0;
    try {
      for (const p of plans) {
        if (cancel.current) break;
        if (
          !Object.keys(p.patch.fields).length &&
          p.patch.artwork === undefined &&
          !p.fileStem
        ) {
          done++;
          continue;
        }
        const result = await send<{ warning?: string }>("music_tag_apply", {
          trackId: p.read.record.id,
          expectedRevision: p.read.record.revision,
          expectedHash: p.read.fingerprint,
          patch: p.patch,
          fileStem: p.fileStem ?? null,
        });
        done++;
        setStatus(`${done}/${plans.length}곡 저장됨`);
        if (result.warning) throw Error(result.warning);
      }
      setStatus(
        `${done}곡 처리 완료${cancel.current ? " · 중지됨" : ""}. 파일별 백업이 남습니다.`,
      );
    } catch (e) {
      setError(
        `${done}곡 처리 후 중단: ${String(e)}. 나머지 곡은 다시 읽고 적용하세요.`,
      );
    } finally {
      setPlans([]);
      setReads([]);
      setBusy(false);
      await music.reloadLibrary();
    }
  }
  async function history() {
    setBusy(true);
    try {
      setBackups(await send<Backup[]>("music_tag_history"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function restore(id: string) {
    setBusy(true);
    music.pause();
    try {
      await send("music_tag_restore", { token: id });
      await music.reloadLibrary();
      setBackups(await send<Backup[]>("music_tag_history"));
      setStatus("파일과 보관함 정보를 복원했습니다.");
      setReads([]);
      setPlans([]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function image(file: File) {
    setBusy(true);
    setError("");
    try {
      setArt(await thumbnail(file,1024));
      invalidate();
    } catch (e) {
      setError(String(e));
    } finally {setBusy(false);}
  }
  const exportRows = () =>
    reads.map((r) => ({ fileName: r.fileName, ...r.info.fields }));
  return (
    <Modal
      title="음악 파일 편집기"
      className="music-workbench"
      onClose={() => {
        if (!busy && !conversionBusy) onClose();
      }}
    >
      <p className="music-help">
        보관함에 복사된 음악 파일의 태그와 파일명을 편집합니다. 바꾼 항목만
        적용하며, 빈 값으로 바꾼 태그는 제거합니다. 저장 전 원본 파일 백업을
        만듭니다.
      </p>
      {!isDesktop && (
        <p role="status">
          실제 파일 읽기·저장·복원은 설치형 PC 앱에서 사용할 수 있습니다.
        </p>
      )}
      <div className="workbench-layout">
        <section className="workbench-fields">
          <h3>태그</h3>
          {Object.entries(TAG_FIELDS).map(([key, label]) => (
            <label key={key}>
              {label}
              {key === "LYRICS" ? (
                <textarea
                  aria-label={label}
                  disabled={busy || !reads.length}
                  value={values[key] ?? ""}
                  onChange={(e) => {
                    setValues({ ...values, [key]: e.target.value });
                    setChanged(new Set([...changed, key]));
                    invalidate();
                  }}
                />
              ) : (
                <input
                  aria-label={label}
                  disabled={busy || !reads.length}
                  placeholder="여러 값·유지"
                  value={values[key] ?? ""}
                  maxLength={4000}
                  onChange={(e) => {
                    setValues({ ...values, [key]: e.target.value });
                    setChanged(new Set([...changed, key]));
                    invalidate();
                  }}
                />
              )}
            </label>
          ))}
          <input
            ref={cover}
            hidden
            type="file"
            accept={ARTWORK_ACCEPT}
            onChange={(e) => {
              if (e.target.files?.[0]) void image(e.target.files[0]);
              e.target.value = "";
            }}
          />
          {art && <img className="workbench-cover" src={art} alt="새 표지" />}
          <div className="form-row">
            <button
              className="secondary"
              disabled={busy || !reads.length}
              onClick={() => cover.current?.click()}
            >
              표지 선택…
            </button>
            <button
              className="secondary"
              disabled={busy || !reads.length}
              onClick={() => {
                setArt("");
                invalidate();
              }}
            >
              표지 제거
            </button>
            <button
              className="secondary"
              disabled={busy || art === undefined}
              onClick={() => {
                setArt(undefined);
                invalidate();
              }}
            >
              표지 유지
            </button>
          </div>
        </section>
        <section className="workbench-files">
          <AudioConvertPanel
            tracks={music.tracks.filter((t) => selected.has(t.id))}
            onBusy={setConversionBusy}
          />
          <ActionGroups
            disabled={busy}
            onChange={(actions) => {
              setGroupActions(actions);
              invalidate();
            }}
          />
          <input
            aria-label="편집할 음악 검색"
            placeholder="음악 검색"
            value={query}
            disabled={busy}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="form-row">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setSelected(new Set(tracks.slice(0, 500).map((t) => t.id)));
                setReads([]);
                invalidate();
              }}
            >
              검색 결과 선택 (최대 500곡)
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setSelected(new Set());
                setReads([]);
                invalidate();
              }}
            >
              선택 해제
            </button>
            <button
              className="primary"
              disabled={!isDesktop || busy || !selected.size}
              onClick={() => void load()}
            >
              선택한 파일 태그 읽기
            </button>
          </div>
          <div className="workbench-table">
            <table>
              <thead>
                <tr>
                  <th>선택</th>
                  <th>제목</th>
                  <th>아티스트</th>
                  <th>앨범</th>
                </tr>
              </thead>
              <tbody>
                {tracks.slice(0, 1000).map((t) => (
                  <tr key={t.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${t.name} 선택`}
                        checked={selected.has(t.id)}
                        disabled={busy}
                        onChange={(e) => {
                          const n = new Set(selected);
                          if (e.target.checked) {
                            if (n.size >= 500) {
                              setError("한 번에 500곡까지 선택하세요.");
                              return;
                            }
                            n.add(t.id);
                          } else n.delete(t.id);
                          setSelected(n);
                          setReads([]);
                          invalidate();
                        }}
                      />
                    </td>
                    <td>{t.name}</td>
                    <td>{t.artist}</td>
                    <td>{t.album}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {tracks.length > 1000 && (
            <p>검색으로 범위를 좁히세요. 처음 1,000곡을 표시합니다.</p>
          )}
          <fieldset disabled={busy}>
            <legend>변환·일괄 작업</legend>
            <label>
              파일명 양식
              <input
                aria-label="파일명 양식"
                value={template}
                onChange={(e) => {
                  setTemplate(e.target.value);
                  invalidate();
                }}
              />
            </label>
            <p className="music-help">
              %title% · %artist% · %album% · %track% · $num(%track%,2). 경로
              변경은 지원하지 않습니다.
            </p>
            <label>
              <input
                type="checkbox"
                checked={fromName}
                onChange={(e) => {
                  setFromName(e.target.checked);
                  invalidate();
                }}
              />{" "}
              파일명 → 태그
            </label>
            <label>
              <input
                type="checkbox"
                checked={rename}
                onChange={(e) => {
                  setRename(e.target.checked);
                  invalidate();
                }}
              />{" "}
              태그 → 파일명
            </label>
            <label>
              <input
                type="checkbox"
                checked={doAction}
                onChange={(e) => {
                  setDoAction(e.target.checked);
                  invalidate();
                }}
              />{" "}
              문자열 작업
            </label>
            <div className="form-row">
              <select
                aria-label="작업 대상 태그"
                value={action.field}
                onChange={(e) => {
                  setAction({ ...action, field: e.target.value });
                  invalidate();
                }}
              >
                <option value="_ALL">전체 태그</option>
                {Object.entries(TAG_FIELDS).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                aria-label="문자열 작업"
                value={action.kind}
                onChange={(e) => {
                  setAction({
                    ...action,
                    kind: e.target.value as TagAction["kind"],
                  });
                  invalidate();
                }}
              >
                <option value="trim">양끝 공백 제거</option>
                <option value="replace">문자열 바꾸기</option>
                <option value="upper">대문자</option>
                <option value="lower">소문자</option>
                <option value="title">단어 첫 글자 대문자</option>
              </select>
            </div>
            {action.kind === "replace" && (
              <div className="form-row">
                <input
                  aria-label="찾을 문자열"
                  value={action.find ?? ""}
                  onChange={(e) => {
                    setAction({ ...action, find: e.target.value });
                    invalidate();
                  }}
                />
                <input
                  aria-label="바꿀 문자열"
                  value={action.replace ?? ""}
                  onChange={(e) => {
                    setAction({ ...action, replace: e.target.value });
                    invalidate();
                  }}
                />
              </div>
            )}
            <label>
              <input
                type="checkbox"
                checked={numbering}
                onChange={(e) => {
                  setNumbering(e.target.checked);
                  invalidate();
                }}
              />{" "}
              선택 순서대로 트랙 번호 매기기
              <input
                aria-label="시작 트랙 번호"
                type="number"
                min={1}
                max={9999}
                value={start}
                onChange={(e) => {
                  setStart(Math.max(1, Math.min(9999, +e.target.value)));
                  invalidate();
                }}
              />
            </label>
          </fieldset>
          {reads.length > 0 && (
            <details>
              <summary>실제 파일 정보·확장 태그 ({reads[0].fileName})</summary>
              <p>
                {reads[0].info.format} ·{" "}
                {reads[0].info.sampleRate ?? "알 수 없음"} Hz ·{" "}
                {reads[0].info.bitDepth ?? "알 수 없음"} bit ·{" "}
                {reads[0].info.audioBitrate ?? "알 수 없음"} kbps
              </p>
              <dl>
                {reads[0].info.extended.map((t, i) => (
                  <div key={i}>
                    <dt>
                      {t.format} / {t.key}
                    </dt>
                    <dd>{t.value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          <div className="form-row">
            <button
              className="secondary"
              disabled={busy || !reads.length}
              onClick={preview}
            >
              변경 미리보기
            </button>
            <button
              className="secondary"
              disabled={busy || !reads.length}
              onClick={() =>
                downloadText(
                  JSON.stringify(exportRows(), null, 2),
                  "music-tags.json",
                )
              }
            >
              태그 JSON 내보내기
            </button>
            <button
              className="secondary"
              disabled={busy || !reads.length}
              onClick={() => {
                const rows = exportRows(),
                  keys = ["fileName", ...Object.keys(TAG_FIELDS)],
                  q = (v: unknown) =>
                    '"' + String(v ?? "").replace(/"/g, '""') + '"';
                downloadText(
                  "\uFEFF" +
                    [
                      keys,
                      ...rows.map((r) =>
                        keys.map((k) => (r as Record<string, string>)[k]),
                      ),
                    ]
                      .map((row) => row.map(q).join(","))
                      .join("\r\n"),
                  "music-tags.csv",
                  "text/csv",
                );
              }}
            >
              태그 CSV 내보내기
            </button>
            <button
              className="secondary"
              disabled={busy || !isDesktop}
              onClick={() => void history()}
            >
              백업 기록
            </button>
          </div>
          {!!plans.length && (
            <section aria-label="태그 변경 미리보기">
              <h3>변경 미리보기</h3>
              {plans.map((p) => (
                <details key={p.read.record.id}>
                  <summary>
                    {p.read.fileName}
                    {p.fileStem ? ` → ${p.fileStem}` : ""} ·{" "}
                    {Object.keys(p.patch.fields).length}개 태그
                    {p.patch.artwork !== undefined ? " · 표지 변경" : ""}
                  </summary>
                  <dl>
                    {Object.entries(p.patch.fields).map(([k, v]) => (
                      <div key={k}>
                        <dt>{TAG_FIELDS[k as keyof typeof TAG_FIELDS]}</dt>
                        <dd>
                          {p.read.info.fields[k] || "(없음)"} → {v || "(제거)"}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ))}
              <button
                className="primary"
                disabled={
                  busy ||
                  conversionBusy ||
                  !isDesktop ||
                  music.libraryBusy ||
                  music.importing
                }
                onClick={() => void apply()}
              >
                미리보기대로 파일에 저장
              </button>
            </section>
          )}
          {!!backups.length && (
            <details open>
              <summary>파일 편집 백업 · 최근 50건</summary>
              <p>
                다른 편집이 적용된 파일은 덮어쓰지 않습니다. 백업은 앱 데이터
                폴더에 원본 크기만큼 남습니다.
              </p>
              {backups.map((b) => (
                <div className="form-row" key={b.id}>
                  <span>
                    {b.title} · {new Date(b.created * 1000).toLocaleString()} ·{" "}
                    {b.status}
                  </span>
                  <button
                    className="secondary"
                    disabled={busy || conversionBusy || b.status === "restored"}
                    onClick={() => void restore(b.id)}
                  >
                    이 작업 전으로 복원
                  </button>
                </div>
              ))}
            </details>
          )}
        </section>
      </div>
      {busy && (
        <button
          className="secondary"
          onClick={() => {
            cancel.current = true;
          }}
        >
          현재 파일 처리 후 중지
        </button>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
