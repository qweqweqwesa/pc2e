import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import type { Track } from "../Music";
type Job = {
  running: boolean;
  stage: string;
  seconds: number;
  path?: string;
  error?: string;
};
export function AudioConvertPanel({
  tracks,
  onBusy,
}: {
  tracks: Track[];
  onBusy: (busy: boolean) => void;
}) {
  const [id, setId] = useState(""),
    [format, setFormat] = useState("mp3"),
    [bitrate, setBitrate] = useState(192),
    [sampleRate, setSampleRate] = useState(0),
    [channels, setChannels] = useState(0),
    [bitDepth, setBitDepth] = useState(16),
    [job, setJob] = useState<Job | null>(null),
    [starting, setStarting] = useState(false),
    [error, setError] = useState("");
  const busy = starting || !!job?.running;
  const send = <T,>(command: string, args: object = {}) =>
    invoke<T>(command, { session: repository.session().epoch, ...args });
  useEffect(() => {
    if (!tracks.some((t) => t.id === id)) setId(tracks[0]?.id ?? "");
  }, [tracks, id]);
  useEffect(() => {
    onBusy(busy);
  }, [busy, onBusy]);
  useEffect(() => {
    if (isDesktop)
      void send<Job | null>("music_convert_status", { cancel: false })
        .then(setJob)
        .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    if (!job?.running) return;
    let active = true;
    const t = setInterval(
      () =>
        void send<Job | null>("music_convert_status", { cancel: false })
          .then((v) => {
            if (active) setJob(v);
          })
          .catch((e) => {
            if (active) setError(String(e));
          }),
      500,
    );
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [job?.running]);
  async function start() {
    setStarting(true);
    setError("");
    try {
      const r = await send<Job | null>("music_convert_start", {
        trackId: id,
        settings: { format, bitrate, sampleRate, channels, bitDepth },
      });
      if (r) setJob(r);
    } catch (e) {
      setError(String(e));
    } finally {
      setStarting(false);
    }
  }
  return (
    <fieldset>
      <legend>음질·오디오 형식 변환</legend>
      <p>
        목록에서 곡을 선택한 뒤 변환하세요. 앱에 포함된 FFmpeg를 사용해 새
        파일로 저장합니다.
      </p>
      <fieldset disabled={busy}>
        <label>
          변환할 곡
          <select
            aria-label="변환할 음악"
            value={id}
            onChange={(e) => setId(e.target.value)}
          >
            <option value="">곡 선택 필요</option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <div className="form-row">
          <label>
            형식
            <select
              aria-label="변환 형식"
              value={format}
              onChange={(e) => {
                setFormat(e.target.value);
                if (e.target.value === "flac" && bitDepth === 32)
                  setBitDepth(24);
              }}
            >
              <option value="mp3">MP3</option>
              <option value="m4a">AAC (M4A)</option>
              <option value="flac">FLAC</option>
              <option value="wav">WAV</option>
              <option value="ogg">Ogg Vorbis</option>
            </select>
          </label>
          <label>
            비트레이트
            <select
              aria-label="변환 비트레이트"
              value={bitrate}
              disabled={["flac", "wav"].includes(format)}
              onChange={(e) => setBitrate(+e.target.value)}
            >
              {[64, 96, 128, 192, 256, 320].map((n) => (
                <option key={n} value={n}>
                  {n} kbps
                </option>
              ))}
            </select>
          </label>
          <label>
            샘플레이트
            <select
              aria-label="변환 샘플레이트"
              value={sampleRate}
              onChange={(e) => setSampleRate(+e.target.value)}
            >
              <option value={0}>원본 유지</option>
              {[44100, 48000, 88200, 96000, 192000].map((n) => (
                <option
                  key={n}
                  value={n}
                  disabled={format === "mp3" && n > 48000}
                >
                  {n} Hz
                </option>
              ))}
            </select>
          </label>
          <label>
            채널
            <select
              aria-label="변환 채널"
              value={channels}
              onChange={(e) => setChannels(+e.target.value)}
            >
              <option value={0}>원본 유지</option>
              <option value={1}>모노</option>
              <option value={2}>스테레오</option>
            </select>
          </label>
          <label>
            비트 깊이
            <select
              aria-label="변환 비트 깊이"
              value={bitDepth}
              disabled={!["flac", "wav"].includes(format)}
              onChange={(e) => setBitDepth(+e.target.value)}
            >
              {[16, 24, 32].map((n) => (
                <option
                  key={n}
                  value={n}
                  disabled={format === "flac" && n === 32}
                >
                  {n} bit
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          className="primary"
          disabled={!isDesktop || !id}
          onClick={() => void start()}
        >
          새 파일로 음질 변환…
        </button>
      </fieldset>
      <p className="music-help">
        원본과 기존 보관함은 유지합니다. 비트레이트·비트 깊이를 높여도 손실된
        음질이 복원되지는 않습니다. 표지는 변환본에 포함하지 않고 ReplayGain
        태그는 제거합니다. 변환본은 파일 추가로 보관함에 가져올 수 있습니다.
      </p>
      {job && (
        <p role="status">
          {job.stage} · 처리한 오디오 {Math.floor(job.seconds)}초
          {job.path ? ` · 저장 위치: ${job.path}` : ""}
        </p>
      )}
      {job?.running && (
        <button
          className="secondary"
          onClick={() =>
            void send("music_convert_status", { cancel: true }).catch((e) =>
              setError(String(e)),
            )
          }
        >
          변환 취소
        </button>
      )}
      {(error || job?.error) && <p role="alert">{error || job?.error}</p>}
    </fieldset>
  );
}
