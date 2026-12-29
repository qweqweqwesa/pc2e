import { MusicMaintenancePanel } from "./MusicMaintenancePanel";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAudioMeter } from "../../lib/audio-meter";
import { Modal } from "../../components/Controls";
import {
  EQ_FREQUENCIES,
  EQ_PRESETS,
  defaultAudioSettings,
  replayGainInfo,
} from "../../lib/music-audio";
import type { MusicState } from "../Music";
export function AudioSettingsDialog({
  music,
  onClose,
}: {
  music: MusicState;
  onClose: () => void;
}) {
  const meter = useAudioMeter(),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [devicesReady, setDevicesReady] = useState(false),
    [error, setError] = useState(""),
    [deviceError, setDeviceError] = useState("");
  const refreshRequest = useRef(0);
  const outputRequest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++refreshRequest.current;
    try {
      const available = await navigator.mediaDevices?.enumerateDevices();
      if (request !== refreshRequest.current) return;
      setDevices((available ?? []).filter((d) => d.kind === "audiooutput"));
      setDevicesReady(!!navigator.mediaDevices?.enumerateDevices);
      setDeviceError("");
    } catch (e) {
      if (request !== refreshRequest.current) return;
      setDevicesReady(false);
      setDeviceError(String(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => {
      refreshRequest.current++;
      outputRequest.current++;
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    };
  }, [refresh]);
  const s = music.audioSettings;
  const output = s.outputDevice ?? "";
  const outputUnavailable = devicesReady && !!output && !devices.some((device) => device.deviceId === output);
  function selectOutput(id: string) {
    const request = ++outputRequest.current;
    setError("");
    void music.selectOutput(id).catch((error) => {
      if (request === outputRequest.current) setError(String(error));
    });
  }
  const change = (patch: Partial<typeof s>) =>
    music.setAudioSettings({ ...s, ...patch });
  const preset =
    Object.entries(EQ_PRESETS).find(([, bands]) =>
      bands.every((v, i) => v === s.bands[i]),
    )?.[0] ?? "사용자 설정";
  const info = replayGainInfo(s, music.current?.replayGain);
  return (
    <Modal title="음질과 재생" className="music-audio-modal" onClose={onClose}>
      <fieldset>
        <legend>곡 사이 연결</legend>
        <label>
          곡 전환
          <select
            value={s.transition ?? "seamless"}
            onChange={(e) =>
              change({
                transition: e.target.value as "off" | "seamless" | "crossfade",
              })
            }
          >
            <option value="off">끄기</option>
            <option value="seamless">다음 곡 미리 준비</option>
            <option value="crossfade">크로스페이드</option>
          </select>
        </label>
        {s.transition === "crossfade" && (
          <label>
            겹치는 시간 {s.crossfadeSeconds ?? 4}초
            <input
              type="range"
              min={1}
              max={12}
              step={1}
              value={s.crossfadeSeconds ?? 4}
              onChange={(e) =>
                change({ crossfadeSeconds: Number(e.target.value) })
              }
            />
          </label>
        )}
        <p className="music-help">
          미리 준비는 다음 파일을 먼저 엽니다. 파일 형식과 WebView 출력 경로에
          따라 전환 공백이 생길 수 있습니다. 크로스페이드는 두 곡을 서서히
          겹치며 한 곡 반복과 취침 종료에는 적용하지 않습니다.
        </p>
      </fieldset>
      <fieldset>
        <legend>취침 타이머</legend>
        <label>
          재생 중지
          <select
            value={
              music.sleepAfterTrack
                ? "track"
                : music.sleepDeadline
                  ? "active"
                  : "off"
            }
            onChange={(e) =>
              e.target.value === "track"
                ? music.stopAfterCurrentTrack()
                : music.setSleep(Number(e.target.value))
            }
          >
            <option value="off">끄기</option>
            {music.sleepDeadline && (
              <option value="active" disabled>
                {new Date(music.sleepDeadline).toLocaleTimeString("ko-KR", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                에 중지
              </option>
            )}
            <option value="track">이 곡이 끝나면</option>
            {[5, 10, 15, 30, 45, 60, 90].map((n) => (
              <option key={n} value={n}>
                {n}분 후
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      <label>
        출력 장치
        <select
          aria-label="음악 출력 장치"
          value={output}
          onChange={(e) => selectOutput(e.target.value)}
        >
          <option value="">시스템 기본</option>
          {!!output && !devices.some((device) => device.deviceId === output) && (
            <option value={output} disabled>
              {outputUnavailable ? "선택한 장치 · 연결 끊김" : "선택한 장치"}
            </option>
          )}
          {devices
            .filter((d) => d.deviceId && d.deviceId !== "default")
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `오디오 장치 ${i + 1}`}
              </option>
            ))}
        </select>
      </label>
      {outputUnavailable && (
        <button className="secondary" onClick={() => selectOutput("")}>
          시스템 기본으로 전환
        </button>
      )}
      <button className="secondary" onClick={() => void refresh()}>
        출력 장치 새로 고침
      </button>
      {error && <p role="alert">{error}</p>}
      {deviceError && <p role="alert">{deviceError}</p>}
      <label className="music-check">
        <input
          type="checkbox"
          checked={s.leveling ?? false}
          onChange={(e) => change({ leveling: e.target.checked })}
        />
        실시간 RMS 음량 보정
      </label>
      <p className="music-help">
        목표 RMS −20 dBFS, 증폭 최대 +12dB·감쇠 최대 −18dB. 무음 증폭을 제한하고
        천천히 보정합니다. ReplayGain과 함께 켜면 두 보정이 적용됩니다.
      </p>
      <div className="form-row" aria-label="실시간 재생 음량">
        <span>입력 RMS {meter.inputDb.toFixed(1)} dBFS</span>
        <span>출력 RMS {meter.outputDb.toFixed(1)} dBFS</span>
        <span>보정 {meter.gainDb.toFixed(1)} dB</span>
      </div>
      <div className="music-audio-heading">
        <label>
          <input
            type="checkbox"
            checked={s.eqEnabled}
            onChange={(e) => change({ eqEnabled: e.target.checked })}
          />
          이퀄라이저 켜기
        </label>
        <select
          aria-label="EQ 프리셋"
          value={preset}
          onChange={(e) => {
            if (EQ_PRESETS[e.target.value])
              change({
                eqEnabled: true,
                bands: [...EQ_PRESETS[e.target.value]],
              });
          }}
        >
          {Object.keys(EQ_PRESETS).map((name) => (
            <option key={name}>{name}</option>
          ))}
          <option>사용자 설정</option>
        </select>
      </div>
      <label>
        프리앰프 <output>{s.eqPreampDb.toFixed(1)} dB</output>
        <input
          type="range"
          aria-label="EQ 프리앰프"
          min={-12}
          max={12}
          step={0.5}
          value={s.eqPreampDb}
          disabled={!s.eqEnabled}
          onChange={(e) => change({ eqPreampDb: Number(e.target.value) })}
        />
      </label>
      <div className="music-eq-bands">
        {EQ_FREQUENCIES.map((frequency, i) => (
          <label key={frequency}>
            <output>
              {s.bands[i] > 0 ? "+" : ""}
              {s.bands[i].toFixed(1)}
            </output>
            <input
              type="range"
              aria-label={`EQ ${frequency} Hz`}
              aria-valuetext={`${s.bands[i]} dB`}
              min={-12}
              max={12}
              step={0.5}
              value={s.bands[i]}
              disabled={!s.eqEnabled}
              onChange={(e) => {
                const bands = [...s.bands];
                bands[i] = Number(e.target.value);
                change({ bands });
              }}
            />
            <span>
              {frequency >= 1000 ? frequency / 1000 + "k" : frequency}
            </span>
          </label>
        ))}
      </div>
      <div className="music-rg-controls">
        <label>
          ReplayGain 기준
          <select
            aria-label="ReplayGain 기준"
            value={s.replayGain}
            onChange={(e) =>
              change({ replayGain: e.target.value as typeof s.replayGain })
            }
          >
            <option value="off">끔</option>
            <option value="track">트랙</option>
            <option value="album">앨범</option>
          </select>
        </label>
        <label>
          ReplayGain 프리앰프 <output>{s.rgPreampDb.toFixed(1)} dB</output>
          <input
            type="range"
            aria-label="ReplayGain 프리앰프"
            min={-12}
            max={12}
            step={0.5}
            value={s.rgPreampDb}
            disabled={s.replayGain === "off"}
            onChange={(e) => change({ rgPreampDb: Number(e.target.value) })}
          />
        </label>
      </div>
      <label className="music-check">
        <input
          type="checkbox"
          checked={s.preventClipping}
          onChange={(e) => change({ preventClipping: e.target.checked })}
        />
        피크 보호·클리핑 방지 보정
      </label>
      <p role="status">
        {music.current
          ? `${music.current.name} · ${info.source} · ${info.db.toFixed(2)} dB`
          : "재생할 곡을 선택하세요."}
      </p>
      <p className="music-help">
        저장된 ReplayGain 태그를 사용합니다. 앨범 태그가 없으면 트랙 태그를
        사용하고, 둘 다 없으면 보정하지 않습니다. 아래에서 음원 전체를 분석해
        트랙 게인과 피크를 계산할 수 있습니다.
      </p>
      <p className="music-help">
        피크 보호는 EQ 증폭을 고려해 입력 게인을 낮추고 출력에 리미터를
        적용합니다. 실제 보정량은 표시한 태그 게인보다 작아질 수 있습니다.
      </p>
      <MusicMaintenancePanel music={music} replayGainOnly />
      <div className="form-row">
        <button
          className="secondary"
          onClick={() => music.setAudioSettings(defaultAudioSettings())}
        >
          기본값 복원
        </button>
        <button className="primary" onClick={onClose}>
          완료
        </button>
      </div>
    </Modal>
  );
}
