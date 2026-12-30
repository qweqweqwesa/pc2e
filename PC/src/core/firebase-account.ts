import { flushData, refreshSession, awaitSessionRefresh } from "./data-store";
import { repository } from "./repository";
import { retrySync, startSync, stopSync, syncNeedsLoginRefresh } from "./cloud-sync";
import { cloudMaintenanceActive } from "./cloud-maintenance";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop, openExternal } from "../lib/desktop";
import { createFirebaseAuth } from "./firebase";
import { updateAccount } from "./account-state";

export interface DesktopConfigStatus {
  projectId: string;
  desktopConfigured: boolean;
}
export function desktopConfigStatus(): Promise<DesktopConfigStatus> {
  return invoke("firebase_config_status");
}
let attempt: string | undefined;
let loginBusy = false;
let generation = 0;
export async function cancelGoogleLogin() {
  if (!loginBusy) return;
  generation++;
  const id = attempt;
  if (id) await invoke("firebase_cancel_google", { id });
}
export async function signInGoogle() {
  if (!isDesktop)
    throw new Error("Google 로그인은 설치형 PC 앱에서 사용하세요.");
  if (loginBusy) throw new Error("로그인이 진행 중입니다.");
  loginBusy = true;
  const epoch = ++generation;
  let stage = "로그인 저장소 준비";
  const advance = (value: string) => { stage = value; if (epoch === generation) updateAccount({loginStage: value}); };
  updateAccount({error: "", loginStage: stage, loading: true});
  try {
    // Prepare and verify protected persistence before opening the browser.
    const auth = await createFirebaseAuth();
    await auth.authStateReady();
    if (epoch !== generation) throw new Error("로그인을 취소했습니다.");
    advance("Google 로그인 화면 준비");
    const request = await invoke<{ id: string; authorizationUrl: string }>(
      "firebase_begin_google",
    );
    attempt = request.id;
    if (epoch !== generation) throw new Error("로그인을 취소했습니다.");
    const url = new URL(request.authorizationUrl);
    if (
      url.origin !== "https://accounts.google.com" ||
      url.pathname !== "/o/oauth2/v2/auth"
    )
      throw new Error("Google 로그인 주소가 올바르지 않습니다.");
    advance("브라우저에서 Google 로그인 대기");
    const tokenRequest = invoke<string>("firebase_finish_google", { id: request.id });
    // Attach a rejection handler before opening the external browser.
    void tokenRequest.catch(() => {});
    await openExternal(url.href);
    const googleToken = await tokenRequest;
    if (epoch !== generation) throw new Error("로그인을 취소했습니다.");
    advance("Firebase 계정 연결");
    const { GoogleAuthProvider, signInWithCredential, signOut } =
      await import("firebase/auth");
    const result = await signInWithCredential(
      auth,
      GoogleAuthProvider.credential(googleToken),
    );
    if (epoch !== generation) {
      await signOut(auth);
      throw new Error("로그인을 취소했습니다.");
    }
    try {
      advance("앱 계정 검증 및 저장소 연결");
      if (!(await activateAccount(result.user, epoch)))
        throw new Error("로그인을 취소했습니다.");
      await attachTokenListener(auth);
      updateAccount({booting: false, loading: false, loginStage: ""});
      await resumeRememberedSync(epoch);
    } catch (error) {
      await signOut(auth);
      throw error;
    }
    return result.user;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    const detail = code.startsWith("auth/") ? `Firebase 인증 오류 (${code})` : error instanceof Error ? error.message : typeof error === "string" ? error : "연결을 완료하지 못했습니다.";
    const failure = new Error(`${stage}: ${detail}`);
    if (epoch === generation) updateAccount({error: failure.message});
    throw failure;
  } finally {
    const id = attempt;
    attempt = undefined;
    if (id) await invoke("firebase_cancel_google", { id }).catch(() => {});
    loginBusy = false;
    updateAccount({loading: false, loginStage: ""});
  }
}
let accountChain: Promise<unknown> = Promise.resolve();
function accountWork<T>(work: () => Promise<T>): Promise<T> {
  const next = accountChain.then(work);
  accountChain = next.catch(() => {});
  return next;
}
export async function signOutFirebase() {
  ++generation;
  await cancelGoogleLogin();
  stopSync();
  await flushData();
  await accountWork(async () => {
    const session = await invoke<{ epoch: string }>("core_session");
    await invoke("core_sign_out", { session: session.epoch });
    await refreshSession();
    updateAccount({ uid: null, syncRemembered: false });
    const { signOut } = await import("firebase/auth");
    await signOut(await createFirebaseAuth());
    updateAccount({ error: "", loading: false, booting: false });
  });
}
export function activateAccount(
  user: import("firebase/auth").User,
  ticket = generation,
  forceRefresh = false,
) {
  return accountWork(async () => {
    if (ticket !== generation) return false;
    if (repository.session().uid !== user.uid) await flushData();
    const epoch = repository.session().epoch;
    const token = await user.getIdToken(forceRefresh);
    if (ticket !== generation) return false;
    const result = await invoke<{ epoch: string; uid: string }>(
      "core_authenticate",
      { token, session: epoch },
    );
    if (ticket !== generation) {
      await invoke("core_sign_out", { session: result.epoch });
      await refreshSession();
      return false;
    }
    // A core:session event may already have started this refresh. Always join it
    // before showing the verified account as connected.
    await awaitSessionRefresh(result.epoch);
    if (ticket !== generation || repository.session().uid !== result.uid || repository.session().epoch !== result.epoch) return false;
    updateAccount({ uid: result.uid, error: "", booting: false });
    return true;
  });
}
let syncIntent = 0;
let syncHold: string | undefined;
async function resumeRememberedSync(ticket: number, recoveryStillCurrent?: () => boolean) {
  if (ticket !== generation || !repository.session().uid) return;
  const epoch = repository.session().epoch;
  if (syncHold === epoch) return;
  const intent = syncIntent;
  const current = () => ticket === generation && repository.session().epoch === epoch &&
    syncIntent === intent && syncHold !== epoch && (recoveryStillCurrent?.() ?? true);
  let enabled: boolean;
  try {
    enabled = await invoke<boolean>("session_sync_enabled", { session: epoch });
  } catch {
    if (current())
      updateAccount({
        error:
          "로그인은 연결했지만 동기화 재개 설정을 읽지 못했습니다. 계정 설정에서 다시 시작하세요.",
      });
    return;
  }
  if (!current()) return;
  updateAccount({ syncRemembered: enabled });
  if (enabled && !cloudMaintenanceActive()) {
    try {
      if (recoveryStillCurrent) await retrySync();
      else await startSync();
    } catch {
      if (current())
        updateAccount({error:"Google 로그인은 연결됐지만 동기화를 시작하지 못했습니다. Firebase 권한과 인터넷 연결을 확인한 뒤 동기화를 다시 시도하세요."});
    }
  }
}
export async function enableSavedSync() {
  if (cloudMaintenanceActive()) throw Error("Firebase 초기화가 끝난 뒤 동기화를 시작하세요.");
  const intent = ++syncIntent;
  const epoch = repository.session().epoch;
  await invoke("session_set_sync", { enabled: true, session: epoch });
  if (repository.session().epoch !== epoch || syncIntent !== intent) return;
  syncHold = undefined;
  updateAccount({ syncRemembered: true });
  await startSync();
}
export async function disableSavedSync() {
  const intent = ++syncIntent;
  const epoch = repository.session().epoch;
  syncHold = epoch;
  stopSync();
  await invoke("session_set_sync", { enabled: false, session: epoch });
  if (repository.session().epoch === epoch && syncIntent === intent)
    updateAccount({ syncRemembered: false });
}
let restorePending: Promise<void> | undefined;
let tokenListenerInstalled = false;
async function attachTokenListener(auth: import("firebase/auth").Auth) {
  if (tokenListenerInstalled) return;
  const { onIdTokenChanged } = await import("firebase/auth");
  if (tokenListenerInstalled) return;
  tokenListenerInstalled = true;
  let first = true;
  let failedEpoch: string | undefined;
  let refreshSequence = 0;
  let verifying = false;
  async function verifyRefresh(user: import("firebase/auth").User) {
    const ticket = generation;
    const epoch = repository.session().epoch;
    const sequence = ++refreshSequence;
    const current = () => sequence === refreshSequence && ticket === generation &&
      auth.currentUser?.uid === user.uid && repository.session().epoch === epoch;
    verifying = true;
    try {
      if (!await activateAccount(user, ticket) || !current()) return;
      const recover = failedEpoch === epoch || syncNeedsLoginRefresh();
      failedEpoch = undefined;
      if (recover) await resumeRememberedSync(ticket, current);
    } catch {
      if (!current()) return;
      failedEpoch = epoch;
      stopSync();
      updateAccount({
        error: "로그인 검증을 갱신하지 못했습니다. 로컬 기록은 보존되며 연결이 돌아오면 다시 시도합니다.",
      });
    } finally {
      if (sequence === refreshSequence) verifying = false;
    }
  }
  const retryVerification = () => {
    const user = auth.currentUser;
    if (!verifying && user && user.uid === repository.session().uid &&
        (failedEpoch === repository.session().epoch || syncNeedsLoginRefresh())) {
      void verifyRefresh(user);
    }
  };
  window.addEventListener("online", retryVerification);
  window.addEventListener("focus", retryVerification);
  onIdTokenChanged(auth, (user) => {
    if (first) {
      first = false;
      return;
    }
    if (user && repository.session().uid === user.uid) {
      void verifyRefresh(user);
    } else if (!user && repository.session().uid) {
      ++generation;
      stopSync();
      void accountWork(async () => {
        const session = await invoke<{ epoch: string }>("core_session");
        await invoke("core_sign_out", { session: session.epoch });
        await refreshSession();
        updateAccount({ uid: null, syncRemembered: false });
      }).catch(() =>
        updateAccount({
          error: "로그인 종료를 처리하지 못했습니다. 앱을 다시 실행하세요.",
        }),
      );
    }
  });
}
export function restoreSavedAccount(): Promise<void> {
  if (restorePending) return restorePending;
  const ticket = generation;
  updateAccount({ loading: true, error: "" });
  restorePending = (async () => {
    try {
      const auth = await createFirebaseAuth();
      await auth.authStateReady();
      if (ticket !== generation) return;
      const user = auth.currentUser;
      if (user) {
        // A stored UID never activates the native account without fresh server verification.
        if (!(await activateAccount(user, ticket, true))) return;
        await resumeRememberedSync(ticket);
      }
      await attachTokenListener(auth);
      if (ticket === generation) updateAccount({ booting: false });
    } catch {
      if (ticket === generation)
        updateAccount({
          error:
            "저장된 로그인을 복원하지 못했습니다. 인터넷 연결을 확인하고 다시 연결하세요. 개인 기록은 유지됩니다.",
        });
    } finally {
      if (ticket === generation) updateAccount({ loading: false });
      restorePending = undefined;
    }
  })();
  return restorePending;
}
export async function forgetSavedLogin() {
  ++generation;
  await cancelGoogleLogin();
  stopSync();
  await flushData();
  await accountWork(async () => {
    const session = await invoke<{ epoch: string }>("core_session");
    await invoke("core_sign_out", { session: session.epoch });
    await refreshSession();
    await invoke("session_forget");
    location.reload();
  });
}
export async function continueWithoutLogin() {
  ++generation;
  stopSync();
  updateAccount({ loading: true });
  try {
    // Rotate the native epoch immediately, even for guest, so an in-flight
    // verification cannot open an account after the user chose guest mode.
    for (let retry = 0; ; retry++) {
      const session = await invoke<{ epoch: string }>("core_session");
      try {
        await invoke("core_sign_out", { session: session.epoch });
        break;
      } catch (error) {
        if (retry >= 1) throw error;
      }
    }
    await refreshSession();
    updateAccount({ booting: false, uid: null, syncRemembered: false });
  } catch {
    updateAccount({
      error: "로그인 없이 시작하지 못했습니다. 다시 시도하세요.",
    });
  } finally {
    updateAccount({ loading: false });
  }
}
export async function initializeTokenRefresh() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  if (getCurrentWindow().label !== "main") {
    updateAccount({ loading: false, booting: false });
    return;
  }
  await restoreSavedAccount();
}
