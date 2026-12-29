import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../../lib/desktop";
import { repository } from "../../core/repository";
import { TAG_FIELDS } from "../../lib/tag-tools";
import {
  validateGroups,
  type ActionGroup,
  type GroupAction,
  type ActionKind,
} from "../../lib/action-groups";
import { downloadText } from "../../lib/playlist-transfer";
const types: Record<ActionKind, string> = {
  trim: "양끝 공백 제거",
  replace: "문자열 치환",
  regex: "정규식 치환",
  upper: "대문자",
  lower: "소문자",
  title: "단어 첫 글자 대문자",
  remove: "태그 제거",
  format: "태그 조합·고정 값",
  number: "연속 번호",
};
export function ActionGroups({
  disabled,
  onChange,
}: {
  disabled: boolean;
  onChange: (actions: GroupAction[]) => void;
}) {
  const [groups, setGroups] = useState<ActionGroup[]>([]),
    [index, setIndex] = useState(-1),
    [enabled, setEnabled] = useState(false),
    [revision, setRevision] = useState(""),
    [ready, setReady] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState("");
  const file = useRef<HTMLInputElement>(null),
    group = groups[index];
  const busy = disabled || saving;
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = isDesktop
          ? await invoke<{ groups: unknown; revision: string }>(
              "music_actions_load",
              { session: repository.session().epoch },
            )
          : {
              groups: JSON.parse(
                localStorage.getItem("archive.preview.actions") ?? "[]",
              ),
              revision: "",
            };
        if (live) {
          setGroups(validateGroups(r.groups));
          setRevision(r.revision);
          setReady(true);
        }
      } catch (e) {
        if (live) setError(String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    onChange(enabled && group ? group.actions : []);
  }, [groups, index, enabled]);
  function edit(actions: GroupAction[]) {
    setGroups((gs) => gs.map((g, i) => (i === index ? { ...g, actions } : g)));
    setStatus("미저장 변경");
  }
  function patch(i: number, p: Partial<GroupAction>) {
    edit(group.actions.map((a, n) => (n === i ? { ...a, ...p } : a)));
  }
  async function save() {
    setError("");
    setSaving(true);
    try {
      validateGroups(groups);
      if (isDesktop) {
        const r = await invoke<{ revision: string }>("music_actions_save", {
          session: repository.session().epoch,
          groups,
          expectedRevision: revision,
        });
        setRevision(r.revision);
      } else
        localStorage.setItem("archive.preview.actions", JSON.stringify(groups));
      setStatus("액션 그룹 저장됨");
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset disabled={busy || !ready}>
      <legend>액션 그룹</legend>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />{" "}
        선택한 그룹을 변경 미리보기에 적용
      </label>
      <div className="form-row">
        <select
          aria-label="액션 그룹 선택"
          value={index}
          onChange={(e) => setIndex(+e.target.value)}
        >
          <option value={-1}>그룹 선택</option>
          {groups.map((g, i) => (
            <option key={g.id} value={i}>
              {g.name}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          disabled={groups.length >= 100}
          onClick={() => {
            setGroups([
              ...groups,
              { id: crypto.randomUUID(), name: "새 액션 그룹", actions: [] },
            ]);
            setIndex(groups.length);
          }}
        >
          새 그룹
        </button>
        <button
          className="secondary"
          disabled={!group || groups.length >= 100}
          onClick={() => {
            setGroups([
              ...groups,
              {
                ...group,
                id: crypto.randomUUID(),
                name: (group.name + " 복사").slice(0, 120),
                actions: group.actions.map((a) => ({ ...a })),
              },
            ]);
            setIndex(groups.length);
          }}
        >
          그룹 복제
        </button>
        <button
          className="secondary"
          disabled={!group}
          onClick={() => {
            setGroups(groups.filter((_, i) => i !== index));
            setIndex(-1);
          }}
        >
          그룹 삭제
        </button>
      </div>
      {group && (
        <>
          <label>
            그룹 이름
            <input
              aria-label="액션 그룹 이름"
              maxLength={120}
              value={group.name}
              onChange={(e) => {
                setGroups(
                  groups.map((g, i) =>
                    i === index ? { ...g, name: e.target.value } : g,
                  ),
                );
              }}
            />
          </label>
          <ol>
            {group.actions.map((a, i) => (
              <li key={i}>
                <div className="form-row">
                  <input
                    aria-label={`액션 ${i + 1} 사용`}
                    type="checkbox"
                    checked={a.enabled}
                    onChange={(e) => patch(i, { enabled: e.target.checked })}
                  />
                  <select
                    aria-label={`액션 ${i + 1} 종류`}
                    value={a.kind}
                    onChange={(e) =>
                      patch(i, {
                        kind: e.target.value as ActionKind,
                        field: a.field === "_ALL" ? "TITLE" : a.field,
                        start: 1,
                        pad: 2,
                      })
                    }
                  >
                    {Object.entries(types).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`액션 ${i + 1} 대상`}
                    value={a.field}
                    onChange={(e) => patch(i, { field: e.target.value })}
                  >
                    {!["number", "format"].includes(a.kind) && (
                      <option value="_ALL">전체 기본 태그</option>
                    )}
                    {Object.entries(TAG_FIELDS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <button
                    className="secondary"
                    disabled={!i}
                    aria-label={`액션 ${i + 1} 위로`}
                    onClick={() => {
                      const n = [...group.actions];
                      [n[i - 1], n[i]] = [n[i], n[i - 1]];
                      edit(n);
                    }}
                  >
                    위로
                  </button>
                  <button
                    className="secondary"
                    disabled={i === group.actions.length - 1}
                    aria-label={`액션 ${i + 1} 아래로`}
                    onClick={() => {
                      const n = [...group.actions];
                      [n[i + 1], n[i]] = [n[i], n[i + 1]];
                      edit(n);
                    }}
                  >
                    아래로
                  </button>
                  <button
                    className="secondary"
                    aria-label={`액션 ${i + 1} 삭제`}
                    onClick={() =>
                      edit(group.actions.filter((_, n) => n !== i))
                    }
                  >
                    삭제
                  </button>
                </div>
                {["replace", "regex"].includes(a.kind) && (
                  <>
                    <input
                      aria-label={`액션 ${i + 1} 찾기`}
                      placeholder={
                        a.kind === "regex" ? "정규식" : "찾을 문자열"
                      }
                      maxLength={4000}
                      value={a.find ?? ""}
                      onChange={(e) => patch(i, { find: e.target.value })}
                    />
                    <label>
                      <input
                        type="checkbox"
                        checked={a.ignoreCase ?? false}
                        onChange={(e) =>
                          patch(i, { ignoreCase: e.target.checked })
                        }
                      />{" "}
                      대소문자 구분 안 함
                    </label>
                  </>
                )}
                {["replace", "regex", "format"].includes(a.kind) && (
                  <input
                    aria-label={`액션 ${i + 1} 값`}
                    placeholder="바꿀 값·%TITLE%·%ARTIST%"
                    maxLength={4000}
                    value={a.value ?? ""}
                    onChange={(e) => patch(i, { value: e.target.value })}
                  />
                )}{" "}
                {a.kind === "number" && (
                  <div className="form-row">
                    <label>
                      시작 번호
                      <input
                        aria-label={`액션 ${i + 1} 시작 번호`}
                        type="number"
                        min={1}
                        max={9999}
                        value={a.start ?? 1}
                        onChange={(e) => patch(i, { start: +e.target.value })}
                      />
                    </label>
                    <label>
                      최소 자릿수
                      <input
                        aria-label={`액션 ${i + 1} 자릿수`}
                        type="number"
                        min={1}
                        max={6}
                        value={a.pad ?? 2}
                        onChange={(e) => patch(i, { pad: +e.target.value })}
                      />
                    </label>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <button
            className="secondary"
            disabled={group.actions.length >= 64}
            onClick={() =>
              edit([
                ...group.actions,
                { field: "TITLE", kind: "trim", enabled: true },
              ])
            }
          >
            액션 추가
          </button>
        </>
      )}
      <div className="form-row">
        <button className="primary" onClick={() => void save()}>
          액션 그룹 저장
        </button>
        <button
          className="secondary"
          disabled={!groups.length}
          onClick={() => {
            try {
              downloadText(
                JSON.stringify(
                  {
                    format: "archive-actions",
                    version: 1,
                    groups: validateGroups(groups),
                  },
                  null,
                  2,
                ),
                "archive-actions.json",
              );
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          그룹 내보내기
        </button>
        <button className="secondary" onClick={() => file.current?.click()}>
          그룹 가져오기…
        </button>
        <input
          hidden
          ref={file}
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f)
              void (async () => {
                try {
                  if (f.size > 256000)
                    throw Error("256KB 이하 파일을 선택하세요.");
                  const v = JSON.parse(await f.text());
                  if (v.format !== "archive-actions" || v.version !== 1)
                    throw Error("아카이브 액션 JSON 형식이 아닙니다.");
                  const incoming = validateGroups(v.groups).map((g) => ({
                    ...g,
                    id: crypto.randomUUID(),
                  }));
                  setGroups(validateGroups([...groups, ...incoming]));
                  setStatus("가져왔습니다. 저장 버튼을 눌러 보관하세요.");
                } catch (e) {
                  setError(String(e));
                }
              })();
          }}
        />
      </div>
      <p className="music-help">
        위에서 아래 순서로 실행합니다. 일반 편집·번호 매기기 다음에 그룹을
        적용하고 마지막에 파일명을 만듭니다. 정규식은 JavaScript 문법이며 $1
        캡처를 지원합니다. 미리보기 전에는 파일을 바꾸지 않습니다.
      </p>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
