import { useState } from "react";
import { Modal } from "../../components/Controls";
import {
  defaultSmart,
  smartTracks,
  validSmart,
  type SmartRule,
  type SmartPlaylist,
} from "../../lib/smart-playlist";
import type { MusicState } from "../Music";
import type { Playlist } from "./useMusic";
export function SmartPlaylistEditor({
  entry,
  music,
  onClose,
  onSaved,
}: {
  entry?: { data: Playlist; revision: number };
  music: MusicState;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [name, setName] = useState(
      entry?.data.name ?? "새 스마트 플레이리스트",
    ),
    [smart, setSmart] = useState<SmartPlaylist>(() =>
      validSmart(entry?.data.smart)
        ? structuredClone(entry!.data.smart!)
        : defaultSmart(),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const update = (index: number, patch: Partial<SmartRule>) =>
    setSmart((s) => ({
      ...s,
      rules: s.rules.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    }));
  const count = smartTracks(music.tracks, smart, music.playStats).length;
  return (
    <Modal
      title={entry ? "스마트 플레이리스트 편집" : "새 스마트 플레이리스트"}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="smart-playlist-modal"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim() || name.length > 120 || !validSmart(smart) || busy)
            return;
          setBusy(true);
          setError("");
          try {
            const id = await music.savePlaylist(
              {
                id: entry?.data.id ?? crypto.randomUUID(),
                name: name.trim(),
                trackIds: [],
                smart,
                updatedAt: new Date().toISOString(),
              },
              entry?.revision ?? 0,
            );
            if (id) onSaved(id);
            else
              setError(
                "저장하지 못했습니다. 조건을 유지했으니 다시 시도하세요.",
              );
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy} className="smart-editor-fields">
          <label>
            이름
            <input
              aria-label="스마트 플레이리스트 이름"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            조건 결합
            <select
              aria-label="스마트 조건 결합"
              value={smart.match}
              onChange={(e) =>
                setSmart({ ...smart, match: e.target.value as "all" | "any" })
              }
            >
              <option value="all">모든 조건 일치</option>
              <option value="any">하나 이상 일치</option>
            </select>
          </label>
          <div className="smart-rules">
            {smart.rules.map((rule, index) => (
              <fieldset key={index}>
                <legend>조건 {index + 1}</legend>
                <select
                  aria-label={`조건 ${index + 1} 항목`}
                  value={rule.field}
                  onChange={(e) => {
                    const field = e.target.value as SmartRule["field"];
                    update(index, {
                      field,
                      op:
                        field === "favorite"
                          ? "is"
                          : field === "addedDays" || field === "plays"
                            ? "less"
                            : "contains",
                      value:
                        field === "favorite"
                          ? "true"
                          : field === "addedDays"
                            ? "30"
                            : field === "plays"
                              ? "1"
                              : "",
                    });
                  }}
                >
                  {Object.entries({
                    name: "곡명",
                    artist: "아티스트",
                    album: "앨범",
                    favorite: "즐겨찾기",
                    addedDays: "최근 추가 일수",
                    plays: "재생 시작 횟수",
                  }).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                {rule.field === "favorite" ? (
                  <select
                    aria-label={`조건 ${index + 1} 값`}
                    value={rule.value}
                    onChange={(e) => update(index, { value: e.target.value })}
                  >
                    <option value="true">즐겨찾는 곡</option>
                    <option value="false">즐겨찾지 않은 곡</option>
                  </select>
                ) : (
                  <>
                    <select
                      aria-label={`조건 ${index + 1} 비교`}
                      value={rule.op}
                      onChange={(e) =>
                        update(index, { op: e.target.value as SmartRule["op"] })
                      }
                    >
                      {(rule.field === "plays"
                        ? [
                            ["less", "미만"],
                            ["is", "같음"],
                            ["more", "초과"],
                          ]
                        : rule.field === "addedDays"
                          ? [["less", "최근 N일 이내"]]
                          : [
                              ["contains", "포함"],
                              ["is", "일치"],
                              ["not", "미포함"],
                            ]
                      ).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label={`조건 ${index + 1} 값`}
                      type={
                        ["plays", "addedDays"].includes(rule.field)
                          ? "number"
                          : "text"
                      }
                      min={rule.field === "addedDays" ? 1 : 0}
                      max={rule.field === "addedDays" ? 36500 : 100000000}
                      maxLength={200}
                      value={rule.value}
                      onChange={(e) => update(index, { value: e.target.value })}
                    />
                  </>
                )}
                <button
                  type="button"
                  className="secondary"
                  disabled={smart.rules.length === 1}
                  onClick={() =>
                    setSmart({
                      ...smart,
                      rules: smart.rules.filter((_, i) => i !== index),
                    })
                  }
                >
                  조건 {index + 1} 삭제
                </button>
              </fieldset>
            ))}
          </div>
          <button
            type="button"
            className="secondary"
            disabled={smart.rules.length >= 12}
            onClick={() =>
              setSmart({
                ...smart,
                rules: [
                  ...smart.rules,
                  { field: "album", op: "contains", value: "" },
                ],
              })
            }
          >
            조건 추가
          </button>
          <label>
            정렬
            <select
              aria-label="스마트 정렬"
              value={smart.sort}
              onChange={(e) =>
                setSmart({
                  ...smart,
                  sort: e.target.value as SmartPlaylist["sort"],
                })
              }
            >
              <option value="name">곡명</option>
              <option value="added">추가 날짜</option>
              <option value="plays">재생 시작 횟수</option>
              <option value="lastPlayed">마지막 재생</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={smart.descending}
              onChange={(e) =>
                setSmart({ ...smart, descending: e.target.checked })
              }
            />
            내림차순
          </label>
          <label>
            최대 곡 수 (0은 제한 없음)
            <input
              aria-label="스마트 최대 곡 수"
              type="number"
              min="0"
              max="10000"
              value={smart.limit}
              onChange={(e) =>
                setSmart({ ...smart, limit: Number(e.target.value) })
              }
            />
          </label>
          <p role="status">
            현재 조건에 맞는 곡 {count}개 · 보관함 변경 시 자동 갱신
          </p>
          {error && <p role="alert">{error}</p>}
          {!validSmart(smart) && (
            <p role="alert">조건 값과 곡 수 범위를 확인하세요.</p>
          )}
        </fieldset>
        <footer>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onClose}
          >
            취소
          </button>
          <button
            className="primary"
            disabled={busy || !name.trim() || !validSmart(smart)}
          >
            {busy ? "저장 중…" : "저장"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
