import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isDesktop } from "../lib/desktop";
export function StartupRecovery({ error }: { error: string }) {
  const [items, setItems] = useState<
      { id: string; created: number; bytes: number }[]
    >([]),
    [id, setId] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [allowed, setAllowed] = useState(false),
    [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void invoke<{ canRestore: boolean; restored: boolean }>("core_boot_status")
      .then((s) => {
        if (active) {
          setAllowed(s.canRestore);
          setRestored(s.restored);
        }
      })
      .catch(() => {});
    void invoke<typeof items>("core_boot_backups")
      .then((v) => {
        if (active) setItems(v.sort((a, b) => b.created - a.created));
      })
      .catch((e) => {
        if (active) setMessage(String(e));
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <main className="empty-state" role="alert">
      <section style={{ maxWidth: 640, padding: 24 }}>
        <h1>앱 시작 복구</h1>
        <p>초기화를 다시 시도하려면 앱을 완전히 닫고 다시 실행하세요.</p>
        <p>
          앱을 준비하지 못했습니다. 원본은 자동 삭제하거나 초기화하지 않습니다.
        </p>
        <p>{error}</p>
        {allowed && !restored && (
          <>
            <label>
              복원할 백업
              <select
                aria-label="시작 복구 백업"
                value={id}
                onChange={(e) => {
                  setId(e.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">선택하세요</option>
                {items.map((v) => (
                  <option key={v.id} value={v.id}>
                    {new Date(v.created * 1000).toLocaleString()} ·{" "}
                    {v.id.split("/")[0]} · {(v.bytes / 1048576).toFixed(1)}MB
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
              모든 계정의 저장 기록을 이 시점으로 복원합니다. 원본 DB와 보조
              파일은 별도로 보존됩니다.
            </label>
            <button
              className="primary"
              disabled={!id || !confirmed || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  setMessage(await invoke<string>("core_boot_restore", { id }));
                  setRestored(true);
                } catch (e) {
                  setMessage(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              백업 검사 후 복원
            </button>
          </>
        )}
        <p role="status">
          {message}
          {restored ? " · 앱을 완전히 닫고 다시 실행하세요." : ""}
        </p>
        <div className="form-row">
          <button
            className="secondary"
            disabled={busy || restored}
            onClick={() => location.reload()}
          >
            화면 다시 불러오기
          </button>
          <button
            className="secondary"
            disabled={busy || !isDesktop}
            onClick={async () => {
              try {
                const value = await invoke("core_boot_diagnostic");
                const url = URL.createObjectURL(
                  new Blob([JSON.stringify(value, null, 2)], {
                    type: "application/json",
                  }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = "Archive-startup-diagnostic.json";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } catch (e) {
                setMessage(String(e));
              }
            }}
          >
            시작 진단 내보내기
          </button>
          {isDesktop && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void getCurrentWindow().close()}
            >
              앱 닫기
            </button>
          )}
        </div>
        <p>
          음악·첨부 파일과 로그인 정보는 백업에 포함되지 않습니다. 복원 후
          동기화는 보류됩니다.
        </p>
      </section>
    </main>
  );
}
