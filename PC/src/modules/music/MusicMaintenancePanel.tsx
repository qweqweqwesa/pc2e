import type { MusicState } from "../Music";
import { isDesktop } from "../../lib/desktop";
export function MusicMaintenanceStatus({ music }: { music: MusicState }) {
  const job = music.maintenanceStatus;
  if (!job && !music.maintenanceError && !music.maintenanceBusy) return null;
  return (
    <section className="music-maintenance-status" aria-label="음악 관리 작업">
      <p role="status">
        {job
          ? `${job.mode === "refresh" ? "음악 정보 다시 불러오기" : "ReplayGain 계산"} · ${job.running ? "진행 중" : job.cancelled ? "취소됨" : "완료"} · ${job.done}/${job.total}곡 · 저장 ${job.saved} · 실패 ${job.failed}`
          : music.maintenanceBusy
            ? "음악 작업 준비 중…"
            : "음악 작업을 완료하지 못했습니다."}
      </p>
      {job?.running && (
        <>
          <progress
            aria-label="음악 관리 진행률"
            value={job.done}
            max={Math.max(1, job.total)}
          />
          <p className="music-help">{job.current}</p>
        </>
      )}
      {music.maintenanceBusy && (
        <button
          className="secondary"
          onClick={() => void music.cancelMaintenance()}
        >
          작업 취소
        </button>
      )}
      {music.maintenanceError && <p role="alert">{music.maintenanceError}</p>}
      {!!job?.errors.length && (
        <details>
          <summary>처리하지 못한 곡 {job.failed}개</summary>
          <ul>
            {job.errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
          </ul>
          {job.failed > job.errors.length && (
            <p>
              첫 {job.errors.length}개 오류를 표시합니다. 실패한 곡의 기존
              정보는 유지합니다.
            </p>
          )}
        </details>
      )}
    </section>
  );
}
export function MusicMaintenancePanel({
  music,
  replayGainOnly = false,
}: {
  music: MusicState;
  replayGainOnly?: boolean;
}) {
  const disabled =
    !isDesktop ||
    !music.ready ||
    music.importing ||
    music.libraryBusy ||
    music.maintenanceBusy;
  return (
    <fieldset>
      <legend>
        {replayGainOnly ? "ReplayGain 분석" : "보관함 다시 불러오기·ReplayGain"}
      </legend>
      {!replayGainOnly && (
        <>
          <p className="music-help">
            음원 파일의 태그·표지·길이를 다시 읽습니다. 곡 ID·추가
            순서·플레이리스트는 유지하며 새 파일은 가져오지 않습니다.
          </p>
          <button
            className="secondary"
            disabled={disabled}
            onClick={() => void music.startMaintenance("refresh")}
          >
            전체 음악 정보 다시 불러오기…
          </button>
        </>
      )}
      <p className="music-help">
        ReplayGain은 음원 전체를 분석해 트랙 게인·피크를 계산하고 보관함에
        저장합니다. 분석에는 설정에서 설치하는 오디오 엔진(FFmpeg)이 필요합니다.
        원본 파일에 태그를 쓰거나 음원을 변환하지 않습니다. 앨범 게인 계산은
        지원하지 않으며, 재생의 앨범 모드는 기존 앨범 태그를 사용하거나 트랙
        값으로 대체합니다.
      </p>
      <div className="form-row">
        <button
          className="secondary"
          disabled={disabled || !music.current}
          onClick={() => {
            if (music.current)
              void music.startMaintenance("replaygain", [music.current.id]);
          }}
        >
          현재 곡 ReplayGain 계산…
        </button>
        <button
          className="secondary"
          disabled={disabled || !music.tracks.length}
          onClick={() => void music.startMaintenance("replaygain")}
        >
          전체 ReplayGain 계산…
        </button>
      </div>
      <MusicMaintenanceStatus music={music} />
    </fieldset>
  );
}
