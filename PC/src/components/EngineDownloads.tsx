import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Modal } from "./Controls";
import { repository } from "../core/repository";
import { isDesktop, openExternal } from "../lib/desktop";
type Engine = {
  id: string;
  title: string;
  url: string;
  downloadBytes: number;
  installedBytes: number;
  installed: boolean;
};
type Status = { supported: boolean; packages: Engine[] };
type Progress = { id: string; stage: string; done: number; total: number };
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
export function EngineDownloads({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const cancelled = useRef(false);
  const mounted = useRef(true);
  const session = () => ({ session: repository.session().epoch });
  const refresh = async () => {
    const result = await invoke<Status>("engine_download_status", session());
    if (mounted.current) setStatus(result);
  };
  useEffect(() => {
    mounted.current = true;
    if (!isDesktop) return;
    let unsubscribe: (() => void) | undefined;
    void refresh().catch((e) => setError(String(e)));
    void listen<Progress>("engine-download-progress", (e) => {
      if (mounted.current) setProgress(e.payload);
    })
      .then((fn) => {
        if (mounted.current) unsubscribe = fn;
        else fn();
      })
      .catch((e) => setError(String(e)));
    return () => {
      mounted.current = false;
      cancelled.current = true;
      unsubscribe?.();
    };
  }, []);
  async function download() {
    setBusy(true);
    setError("");
    setMessage("");
    cancelled.current = false;
    const epoch = repository.session().epoch;
    try {
      for (const id of selected) {
        if (cancelled.current) break;
        if (repository.session().epoch !== epoch)
          throw Error("계정이 변경되어 다운로드를 중단했습니다.");
        setProgress({ id, stage: "연결 중", done: 0, total: 0 });
        await invoke("engine_download_install", { id, session: epoch });
        await refresh();
      }
      if (!cancelled.current) {
        setSelected([]);
        setMessage("선택한 엔진 설치가 완료됐습니다.");
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      if (mounted.current) {
        setBusy(false);
        setProgress(undefined);
      }
    }
  }
  async function cancel() {
    cancelled.current = true;
    try {
      await invoke("engine_download_cancel", session());
      setMessage(
        "취소 중입니다. 네트워크 응답이 돌아오면 임시 파일을 정리합니다.",
      );
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <Modal
      title="추가 기능 다운로드"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p>
        필요한 엔진만 선택해 설치하세요. 기본 앱에는 대용량 엔진이 포함되지
        않습니다. 동영상 확장 재생·음악 변환·DS 실행은 해당 엔진을 설치한 뒤
        사용할 수 있습니다.
      </p>
      {!isDesktop && <p>Windows 11 PC 앱의 설정에서 다운로드할 수 있습니다.</p>}
      {status?.packages.map((engine) => (
        <div key={engine.id}>
          <label>
            <input
              type="checkbox"
              disabled={busy || engine.installed || !status.supported}
              checked={selected.includes(engine.id)}
              onChange={(e) =>
                setSelected((s) =>
                  e.target.checked
                    ? [...s, engine.id]
                    : s.filter((id) => id !== engine.id),
                )
              }
            />{" "}
            {engine.title}
          </label>
          <p>
            {engine.installed
              ? "설치됨 · 실행 전 무결성 검사"
              : engine.downloadBytes
                ? `다운로드 ${mb(engine.downloadBytes)}`
                : "다운로드 크기는 연결 후 표시"}{" "}
            · 설치 {mb(engine.installedBytes)}
          </p>
          <button
            className="control"
            onClick={() =>
              void openExternal(engine.url).catch((e) => setError(String(e)))
            }
          >
            공식 다운로드 링크
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {progress && (
        <p role="status">
          {status?.packages.find((p) => p.id === progress.id)?.title} ·{" "}
          {progress.stage}{" "}
          {progress.total > 0
            ? `${mb(progress.done)} / ${mb(progress.total)}`
            : ""}
        </p>
      )}
      {busy ? (
        <button className="control" onClick={() => void cancel()}>
          다운로드 취소
        </button>
      ) : (
        <button
          className="control"
          disabled={!status?.supported || selected.length === 0}
          onClick={() => void download()}
        >
          선택 항목 다운로드{error ? " · 재시도" : ""}
        </button>
      )}
      <p>
        공식 배포 파일의 SHA-256과 각 엔진 파일을 검사합니다. 배포 파일이 바뀌면
        설치를 중단합니다. 임의 URL·실행 파일을 설치하지 않습니다. 이 설정은
        엔진만 다루며 보관함·게임·저장 데이터는 이동하지 않습니다.
      </p>
    </Modal>
  );
}
