import { invoke } from "@tauri-apps/api/core";
import { flushData, getDataStatus, refreshSession } from "./data-store";
import { awaitCloudSends, stopSync } from "./cloud-sync";
import { beginCloudMaintenance } from "./cloud-maintenance";
import { useEffect, useState } from "react";
import { Modal } from "../components/Controls";
import { isDesktop } from "../lib/desktop";
import { repository, type CoreStatus } from "./repository";

export function StoragePanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<CoreStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState("");
  const [snapshots, setSnapshots] = useState<
    { id: string; bytes: number; created: number; category: string }[]
  >([]);
  const [paused, setPaused] = useState(false),
    [selected, setSelected] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const [backupEpoch, setBackupEpoch] = useState("");
  async function reloadBackups() {
    const session = repository.session().epoch;
    const value = await invoke<{
      items: typeof snapshots;
      paused: boolean;
      error?: string;
    }>("core_backups", { session });
    if (repository.session().epoch !== session) return;
    setBackupEpoch(session);
    setSnapshots(value.items.sort((a, b) => b.created - a.created));
    setPaused(value.paused);
    if (value.error) setError(value.error);
  }
  useEffect(() => {
    if (isDesktop) void reloadBackups().catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    let active = true;
    if (isDesktop)
      void repository
        .status()
        .then((v) => {
          if (active) setStatus(v);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, []);
  return (
    <Modal title="저장 공간" onClose={onClose}>
      {isDesktop ? (
        <>
          <p>
            {status
              ? `개인 기록 ${status.privateRecords}개 · 공용 음악 기록 ${status.musicRecords}개`
              : error
                ? "저장소를 열지 못했습니다."
                : "저장소를 확인하고 있습니다…"}
          </p>
          <p className="muted">
            백업에는 모든 계정과 공용 음악의 SQLite 기록이 들어갑니다. 음악·첨부
            파일 자체는 포함하지 않습니다. 메모만 내보내려면 ‘메모 백업
            내보내기’를 사용하세요.
          </p>
          {backup && (
            <p role="status" style={{ overflowWrap: "anywhere" }}>
              백업 저장 위치: {backup}
            </p>
          )}
          <section>
            <h3>자동 백업과 복원</h3>
            <p>
              변경된 기록은 앱 실행 중 약 30분 간격으로 백업합니다. 자동 사본은
              최근 사본과 일별 7개·주별 4개·30일 단위 6개를 총 256MB 안에서 보관합니다. 감상 기록 10개 이상을 한 번에 삭제할 때는 별도 사본을 만듭니다. 복원은 이 앱의 저장 기록 전체에
              적용됩니다.
            </p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void reloadBackups().catch((e) => setError(String(e)))
              }
            >
              백업 목록 새로 고침
            </button>
            <label>
              복원할 백업
              <select
                aria-label="복원할 백업"
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">백업 선택</option>
                {snapshots.map((item) => (
                  <option key={item.id} value={item.id}>
                    {new Date(item.created * 1000).toLocaleString()} ·{" "}
                    {item.category === "automatic"
                      ? "자동"
                      : item.category === "manual"
                        ? "수동"
                        : item.category === "before-delete" ? "대량 삭제 전" : item.category === "conflicts"
                          ? "충돌 보호 사본"
                          : "복원 전"}{" "}
                    · {(item.bytes / 1048576).toFixed(1)}MB
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              다른 편집 창을 닫고 미저장 내용을 확보했습니다. 전체 기록을 선택한
              시점으로 되돌립니다.
            </label>
            <button
              className="destructive"
              disabled={!selected || !confirmed || busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  const session = backupEpoch;
                  const verifySession = () => {
                    if (repository.session().epoch !== session)
                      throw Error("보관함이 변경되었습니다. 백업 목록을 다시 여세요.");
                  };
                  verifySession();
                  const status = getDataStatus();
                  if (status.error)
                    throw Error(
                      "미저장 오류를 먼저 해결하거나 초안을 내보내세요.",
                    );
                  await flushData();
                  verifySession();
                  const endMaintenance = beginCloudMaintenance();
                  try {
                    stopSync();
                    await awaitCloudSends();
                    verifySession();
                    await invoke("core_restore", { id: selected, session });
                    try {
                      for(const key of Object.keys(localStorage))
                        if(key.startsWith("archive.cursor.2.")||key.startsWith("archive.pendingFiles.1.")) localStorage.removeItem(key);
                    } catch { /* the restored database is already paused */ }
                  } finally {
                    endMaintenance();
                  }
                  await refreshSession();
                  setSelected("");
                  setConfirmed(false);
                  setPaused(true);
                  await reloadBackups();
                  setBackup(
                    "복원했습니다. 복원 전 사본을 남겼으며 동기화는 보류되었습니다.",
                  );
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              선택한 백업 복원
            </button>
            {paused && (
              <>
                <p role="status">
                  복원 후 동기화가 보류되어 있습니다. 내용을 확인한 뒤
                  허용하세요. 서버와 다른 수정은 충돌 확인이 필요할 수 있습니다.
                </p>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      if (repository.session().epoch !== backupEpoch)
                        throw Error("보관함이 변경되었습니다. 동기화 설정을 다시 여세요.");
                      await invoke("core_resume_sync", {
                        session: backupEpoch,
                      });
                      setPaused(false);
                      await refreshSession();
                    } catch (e) {
                      setError(String(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  확인 완료 · 동기화 시작 허용
                </button>
              </>
            )}
            <button className="secondary"
              disabled={!status || busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await flushData();
                  setBackup(await repository.backup());
                  await reloadBackups();
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "백업 중…" : "지금 백업"}
            </button>
          </section>
          <footer>
            <button className="primary" onClick={onClose}>
              닫기
            </button>
          </footer>
        </>
      ) : (
        <>
          <p>새 데이터 저장소는 설치형 PC 앱에서 사용할 수 있습니다.</p>
          <p>
            이 미리보기의 메모와 음악은 현재 브라우저에 저장됩니다.
            로그인·클라우드 동기화는 아직 연결되지 않았습니다.
          </p>
          <footer>
            <button className="primary" onClick={onClose}>
              닫기
            </button>
          </footer>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
