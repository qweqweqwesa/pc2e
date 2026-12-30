import {thumbnail, ARTWORK_ACCEPT} from "../../lib/music-artwork";
import {readLyricFile} from "../../lib/music-lyrics";
import { useRef, useState } from "react";
import { Modal } from "../../components/Controls";
import type { Track, MusicState } from "../Music";
import type { TrackPatch } from "../../lib/music-edit";
const fields = [
  ["name", "곡명"],
  ["artist", "아티스트"],
  ["album", "앨범"],
  ["albumArtist", "앨범 아티스트"],
  ["disc", "디스크 번호"],
  ["trackNumber", "트랙 번호"],
  ["genre","장르"],
  ["year","연도"],
] as const;
export function TrackEditor({
  tracks,
  music,
  onClose,
}: {
  tracks: Track[];
  music: MusicState;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map(([key]) => [
        key,
        tracks.every((t) => t[key] === tracks[0][key])
          ? String(tracks[0][key] ?? "")
          : "",
      ]),
    ),
  );
  const [lyrics,setLyrics]=useState(tracks.length===1?tracks[0].lyrics??"":"");
  const [changed, setChanged] = useState<Set<string>>(new Set()),
    [artwork, setArtwork] = useState<string | undefined>(tracks[0]?.artwork),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const cover = useRef<HTMLInputElement>(null);
  async function chooseCover(file: File) {
    setBusy(true);
    setError("");
    try {
      setArtwork(await thumbnail(file,1024));
      setChanged((value)=>new Set([...value,"artwork"]));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={tracks.length === 1 ? "노래 정보" : `${tracks.length}노래 정보 편집`}
      onClose={() => {
        if (!busy && !music.libraryBusy) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || music.libraryBusy) return;
          const patch: TrackPatch = {};
          for (const [key] of fields) {
            if (!changed.has(key)) continue;
            if (key === "disc" || key === "trackNumber" || key==="year")
              patch[key] = values[key].trim() ? Number(values[key]) : undefined;
            else patch[key] = values[key].trim();
          }
          if (changed.has("artwork")) patch.artwork = artwork;
          setBusy(true);
          if(changed.has("lyrics")) patch.lyrics=lyrics;
          setError("");
          void music
            .updateTracks(tracks.map((track) => ({ track, patch })))
            .then((ok) => {
              if (ok) onClose();
              else
                setError(
                  "일부 정보를 저장하지 못했습니다. 알림을 확인하고 다시 시도하세요.",
                );
            })
            .finally(() => setBusy(false));
        }}
      >
        {fields
          .filter(
            ([key]) =>
              tracks.length === 1 ||
              !["name", "disc", "trackNumber"].includes(key),
          )
          .map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                aria-label={label}
                type={
                  key === "disc" || key === "trackNumber" || key==="year" ? "number" : "text"
                }
                min={1}
                max={9999}
                maxLength={1000}
                required={
                  tracks.length === 1 && ["name", "album"].includes(key)
                }
                value={values[key]}
                placeholder={
                  tracks.length > 1 ? "여러 값 · 바꾼 항목만 적용" : ""
                }
                onChange={(e) => {
                  setValues({ ...values, [key]: e.target.value });
                  setChanged((s) => new Set([...s, key]));
                }}
              />
            </label>
          ))}
        <label>가사<textarea aria-label="가사" rows={6} maxLength={200000} value={lyrics} placeholder={tracks.length>1?"바꾼 항목만 적용":"일반 가사 또는 LRC"} onChange={e=>{setLyrics(e.target.value);setChanged(s=>new Set([...s,"lyrics"]));}}/></label>
        <label>가사 파일 가져오기<input aria-label="가사 파일 가져오기" type="file" accept=".lrc,.txt" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file){setBusy(true);void readLyricFile(file).then(text=>{setLyrics(text);setChanged(s=>new Set([...s,"lyrics"]));}).catch(e=>setError(String(e))).finally(()=>setBusy(false));}}}/></label>
        <div className="music-cover-editor">
          {artwork && <img src={artwork} alt="앨범 표지" />}
          <input
            ref={cover}
            aria-label="표지 이미지 선택"
            type="file"
            accept={ARTWORK_ACCEPT}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void chooseCover(file);
              e.target.value = "";
            }}
          />
          <div className="form-row">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => cover.current?.click()}
            >
              표지 선택…
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setArtwork(undefined);
                setChanged((s) => new Set([...s, "artwork"]));
              }}
            >
              표지 제거
            </button>
          </div>
        </div>
        <p className="music-help">
          바꾼 항목만 선택한 곡에 적용합니다. 앱 보관함의 정보만 수정하며 오디오
          파일의 태그와 파일명은 유지합니다.
        </p>
        {error && <p role="alert">{error}</p>}
        <button
          className="primary"
          disabled={busy || music.libraryBusy || !changed.size}
        >
          {busy ? "저장 중…" : "저장"}
        </button>
      </form>
    </Modal>
  );
}
export function RemoveTrackDialog({
  track,
  music,
  onClose,
}: {
  track: Track;
  music: MusicState;
  onClose: () => void;
}) {
  const [deleteFile, setDeleteFile] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal
      title="보관함에서 곡 제거"
      onClose={() => {
        if (!music.libraryBusy) onClose();
      }}
    >
      <p>“{track.name}”을 보관함·플레이리스트·재생 대기에서 제거합니다.</p>
      <label className="music-check">
        <input
          type="checkbox"
          checked={deleteFile}
          disabled={!!track.externalFile || music.libraryBusy}
          onChange={(e) => setDeleteFile(e.target.checked)}
        />
        보관한 파일도 휴지통으로 이동
      </label>
      <p className="music-help">
        선택하지 않으면 파일은 현재 위치에 남습니다. 가져오기 전의 원본 파일은
        건드리지 않습니다. 브라우저 미리보기에서는 선택 시 저장된 오디오
        복사본을 지웁니다.
      </p>
      {track.externalFile && <p className="music-help">연결된 외부 파일은 보관함 항목만 제거합니다. 원본 파일은 유지합니다.</p>}
      {error && <p role="alert">{music.removeError || error}</p>}
      <div className="form-row">
        <button
          className="secondary"
          disabled={music.libraryBusy}
          onClick={onClose}
        >
          취소
        </button>
        <button
          className="primary"
          disabled={music.libraryBusy}
          onClick={() =>
            void music.removeTrack(track, deleteFile && !track.externalFile).then((ok) => {
              if (ok) onClose();
              else setError("제거하지 못했습니다. 알림을 확인하세요.");
            })
          }
        >
          제거
        </button>
      </div>
    </Modal>
  );
}
