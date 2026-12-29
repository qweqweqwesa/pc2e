import { useTransferSummary } from "./attachment-status";
import { CloudResetPanel } from "./CloudResetPanel";
import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { Modal } from "../components/Controls";
import { isDesktop } from "../lib/desktop";
import { createFirebaseAuth, readFirebaseConfig } from "./firebase";
import {
  cancelGoogleLogin,
  desktopConfigStatus,
  signInGoogle,
  signOutFirebase,
  type DesktopConfigStatus,
  restoreSavedAccount,
  enableSavedSync,
  disableSavedSync,
  forgetSavedLogin,
} from "./firebase-account";
import {
  useActivity, useSyncState,
  retrySync,
  syncConflicts,
  resolveSync,
  canCopyJournalConflict,
  copyJournalConflict,
} from "./cloud-sync";
import { useAccountState } from "./account-state";
import type { SyncRecord } from "./repository";
function message(error: unknown) {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "code" in error)
    return `Firebase 연결 실패 (${String(error.code)}). 로그인과 프로젝트 설정을 확인하세요.`;
  return error instanceof Error
    ? error.message
    : "계정 연결을 처리하지 못했습니다.";
}
function summary(value: Record<string, unknown> | undefined) {
  if (!value) return "삭제된 항목";
  const details = [
    ["작성자·제작자", value.creator], ["분류", value.kind],
    ["별점", value.rating], ["상태", value.status],
    ["시작일", value.startDate], ["완료일", value.completedDate],
    ["즐겨찾기", value.favorite],
  ].filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .map(([label, v]) => `${label}: ${String(v)}`);
  return [value.deleted === true ? "휴지통에 있는 버전" : undefined, value.title, value.body, value.extra, value.memo, value.review, value.episodes, value.ova, value.oad, value.sp, value.date, value.folder, value.url,
    ...details,
    Array.isArray(value.tags) ? "태그: " + value.tags.join(", ") : undefined,
    Array.isArray(value.tasks) ? "할 일: " + JSON.stringify(value.tasks) : undefined,
    Array.isArray(value.attachments) ? "첨부: " + JSON.stringify(value.attachments) : undefined,
  ].filter((v) => typeof v === "string").join("\n\n");
}
export function AccountPanel({ onClose }: { onClose: () => void }) {
  const sync = useSyncState();
  const activity=useActivity();
  const transfers = useTransferSummary();
  const [largeEnabled,setLargeEnabled]=useState(false);
  useEffect(()=>{if(!sync.running)setLargeEnabled(false)},[sync.running]);
  const account = useAccountState();
  const [status, setStatus] = useState<DesktopConfigStatus>();
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState<"all" | "storage" | null>(null);
  const [error, setError] = useState("");
  const [conflicts, setConflicts] = useState<SyncRecord[]>([]);
  const [savedCopies, setSavedCopies] = useState<Record<string, boolean>>({});
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    let disposed = false;
    let unAuth: (() => void) | undefined;
    if (isDesktop) {
      void desktopConfigStatus()
        .then((v) => {
          if (!disposed) setStatus(v);
        })
        .catch((e) => {
          if (!disposed) setError(message(e));
        });
      void (async () => {
        const auth = await createFirebaseAuth();
        const { onAuthStateChanged } = await import("firebase/auth");
        if (disposed) return;
        unAuth = onAuthStateChanged(auth, (value) => {
          if (!disposed) setUser(value);
        });
      })().catch((e) => {
        if (!disposed) setError(message(e));
      });
    }
    return () => {
      disposed = true;
      active.current = false;
      unAuth?.();
      // A native account switch remounts this panel. Only an explicit user
      // cancellation may abort the application-owned Google login request.
    };
  }, []);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (active.current) setError(message(e));
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <Modal title="계정 및 동기화" onClose={onClose}>
      <p>기존 Firebase 프로젝트 연결 · {readFirebaseConfig().projectId}</p>
      {!isDesktop ? (
        <>
          <p>Google 계정 연결은 설치형 PC 앱에서 사용할 수 있습니다.</p>
          <p>이 미리보기에서는 로그인하거나 서버 데이터를 변경하지 않습니다.</p>
        </>
      ) : (
        <>
          <p>
            {user
              ? `${user.displayName || user.email || "Google 계정"} ${account.uid === user.uid ? "연결됨" : "· 재연결 필요"}`
              : "Google 계정으로 연결하세요."}
          </p>
          {!status?.desktopConfigured && (
            <p>
              내장된 Google Desktop 로그인 설정을 확인하지 못했습니다.
              앱 패키지의 설정을 점검하세요.
            </p>
          )}
          {account.error && (
            <>
              <p role="alert">{account.error}</p>
              <button
                disabled={busy || account.loading}
                onClick={() => void act(forgetSavedLogin)}
              >
                저장된 로그인 지우기
              </button>
            </>
          )}
          {user && (!account.uid || account.error) && (
            <button
              disabled={busy || account.loading}
              onClick={() => void act(restoreSavedAccount)}
            >
              저장된 로그인 다시 연결
            </button>
          )}
          {account.loginStage && <p role="status">{account.loginStage}</p>}
          <div className="form-row">
            {!user ? (
              <button
                className="primary"
                disabled={busy || account.loading || !status?.desktopConfigured}
                onClick={() =>
                  void act(async () => {
                    await signInGoogle();
                  })
                }
              >
                Google로 연결
              </button>
            ) : (
              <button disabled={busy || account.loading} onClick={() => void act(signOutFirebase)}>
                로그아웃
              </button>
            )}
            {account.loading && !!account.loginStage && (
              <button
                onClick={() =>
                  void cancelGoogleLogin().catch((e) => setError(message(e)))
                }
              >
                로그인 취소
              </button>
            )}
          </div>
          <p className="muted">
            로그인은 Windows 사용자 보안 기능으로 암호화해 보관합니다. 다시
            실행하면 계정을 검증한 뒤 연결합니다. 개인 기록은 계정별로, 음악
            보관함은 공용으로 사용합니다.
          </p>
          {user && account.uid === user.uid && (
            <>
              <div className="form-row">
                <button
                  disabled={busy || sync.running}
                  onClick={() => void act(enableSavedSync)}
                >
                  동기화 시작
                </button>
                <button
                  disabled={busy || (!sync.running && !account.syncRemembered)}
                  onClick={() => void act(disableSavedSync)}
                >
                  동기화 중지
                </button>
              </div>
              {account.syncRemembered && (
                <p className="muted">
                  다음 실행 시 이 계정의 동기화를 다시 시작합니다.
                </p>
              )}
              <p role="status">
                {sync.running
                  ? sync.ready
                    ? "동기화 연결됨"
                    : "서버 연결 중…"
                  : "동기화 중지"}{" "}
                · 전체 전송 대기 {sync.pending}개 · 충돌 {sync.conflicts}개<br/>
                메모 전송 대기 {sync.pendingNotes ?? 0}개 · 메모 충돌 {sync.conflictingNotes ?? 0}개<br/>{transfers}
              </p>
              <p className="muted">
                메모·일정·감상 기록을 동기화합니다. 첨부 전송이 일시적으로 지연되면 확인된 원본을 대기열에 남기고 본문부터 전송합니다. 공용 음악 파일은
                업로드하지 않습니다.
              </p>
              {sync.running&&<button disabled={busy} onClick={()=>{
                window.dispatchEvent(new Event("archive:allow-large"));
                setLargeEnabled(true);
              }}>{largeEnabled?"대용량 전송 허용됨 · 다시 전송":"이번 연결에서 2 MiB 초과 첨부 전송 허용"}</button>}
              {sync.retryAt > 0 && (
                <p role="status">
                  일시적인 연결 오류입니다. 잠시 후 자동으로 다시 전송합니다.
                </p>
              )}
              {sync.error && <p role="alert">{sync.error}</p>}
              <details>
                <summary>현재 연결 기록 · {activity.mode}</summary>
                <p>마지막 서버 확인 {activity.last?new Date(activity.last).toLocaleString():"대기 중"}</p>
                <p>수신 처리 {activity.received}개 · 저장 확인 {activity.written}개 (Firebase 청구 수치와 다를 수 있습니다.)</p>
                {activity.log.map((entry,i)=><p key={i}>{entry}</p>)}
              </details>
              {sync.running && (
                <button disabled={busy} onClick={() => void act(retrySync)}>
                  지금 다시 전송
                </button>
              )}
              <button className="danger" disabled={busy || account.loading} onClick={() => setResetOpen("storage")}>이전 Cloud Storage 파일 정리…</button>
              <button className="danger" disabled={busy || account.loading} onClick={() => setResetOpen("all")}>Firebase 초기화…</button>
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => setConflicts(await syncConflicts()))
                }
              >
                충돌 확인
              </button>
              {conflicts.map((item) => {
                const copyKey = JSON.stringify([item.reviewSession, item.id, item.local?.version]);
                const copied = savedCopies[copyKey];
                return (
                  <div key={item.kind + item.id}>
                    <h3>{String(item.data.title || item.id)}</h3>
                    <label>
                      이 기기 내용
                      <textarea
                        readOnly
                        rows={4}
                        value={item.local?.deleted ? "완전 삭제된 버전":summary(item.local?.data)}
                      />
                    </label>
                    <label>
                      서버 내용
                      <textarea
                        readOnly
                        rows={4}
                        value={item.deleted ? "완전 삭제된 버전" : summary(item.data)}
                      />
                    </label>
                    <div className="form-row">
                      <button
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await resolveSync(
                              item.kind,
                              item.id,
                              false,
                              { version: item.version, deleted: item.deleted, data: item.data },
                              item.local,
                              item.reviewSession,
                            );
                            setConflicts(await syncConflicts());
                          })
                        }
                      >
                        이 기기 내용 사용
                      </button>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await resolveSync(
                              item.kind,
                              item.id,
                              true,
                              { version: item.version, deleted: item.deleted, data: item.data },
                              item.local,
                              item.reviewSession,
                            );
                            setConflicts(await syncConflicts());
                          })
                        }
                      >
                        서버 내용 사용
                      </button>
                      {canCopyJournalConflict(item) && (
                        <button
                          disabled={busy || copied !== undefined}
                          onClick={() => void act(async () => {
                            const inserted = await copyJournalConflict(item);
                            if (active.current) setSavedCopies((previous) => ({ ...previous, [copyKey]: inserted }));
                          })}
                        >
                          이 기기 내용을 새 감상기록으로 저장
                        </button>
                      )}
                    </div>
                    {copied !== undefined && (
                      <p role="status">
                        {copied ? "감상기록 사본을 기기에 저장했습니다." : "이 버전의 사본은 이미 저장한 적이 있습니다."}
                        {" 원래 기록의 충돌은 위에서 해결할 수 있습니다."}
                      </p>
                    )}
                  </div>
                );
              })}
            </>
          )}
          <p>
            동기화는 이 계정의 새 기록을 주고받습니다. 기존 데이터 이전과 음악
            파일 업로드는 하지 않습니다.
          </p>
        </>
      )}
      {resetOpen && <CloudResetPanel key={resetOpen} storageOnly={resetOpen === "storage"} onClose={() => setResetOpen(null)} />}
      {error && error !== account.error && <p role="alert">{error}</p>}
      <footer>
        <button className="primary" onClick={onClose}>
          닫기
        </button>
      </footer>
    </Modal>
  );
}
