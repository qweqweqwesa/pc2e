import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const mocks = {
  "react": `export const useSyncExternalStore = (_,read) => read(); export const useState = initial => [initial,()=>{}]; export const useRef = current => ({current}); export const useEffect = setup => {const cleanup=setup();if(cleanup)globalThis.__accountTest.panelCleanups.push(cleanup);};`,
  "react/jsx-runtime": `export const jsx = () => null; export const jsxs = jsx; export const Fragment = Symbol('Fragment');`,
  "../components/Controls": `export const Modal = () => null;`,
  "./CloudResetPanel": `export const CloudResetPanel = () => null;`,
  "./data-store": `export const flushData = () => globalThis.__accountTest.flush(); export const refreshSession = async () => {const h = globalThis.__accountTest; await h.refresh(); h.view = {...h.native};}; export const awaitSessionRefresh = refreshSession; export const collectionStore = () => ({items: []});`,
  "./repository": `export const repository = {session: () => globalThis.__accountTest.view};`,
  "./cloud-sync": `export const useActivity = () => ({mode:"idle",last:0,received:0,written:0,log:[]}); export const startSync = async () => {const h = globalThis.__accountTest; h.events.push('sync-start'); if(!h.native.uid) throw Error('unverified sync'); await h.sync();}; export const stopSync = () => globalThis.__accountTest.events.push('sync-stop'); export const useSyncState = () => ({running:false}); export const retrySync = async () => {const h=globalThis.__accountTest;h.events.push("sync-retry");h.expired=false;}; export const syncNeedsLoginRefresh = () => globalThis.__accountTest.expired; export const syncConflicts = async () => []; export const resolveSync = async () => {}; export const canCopyJournalConflict = () => false; export const copyJournalConflict = async () => {throw Error("unexpected conflict copy");};`,
  "./account-state": `export const updateAccount = patch => Object.assign(globalThis.__accountTest.state, patch); export const useAccountState = () => globalThis.__accountTest.state;`,
  "./firebase": `export const createFirebaseAuth = () => globalThis.__accountTest.auth(); export const readFirebaseConfig = () => ({projectId:"test"});`,
  "../lib/desktop": `export const isDesktop = true; export const openExternal = async () => {globalThis.__accountTest.events.push("open-google");};`,
  "@tauri-apps/api/core": `export const invoke = (...args) => globalThis.__accountTest.invoke(...args);`,
  "@tauri-apps/api/window": `export const getCurrentWindow = () => ({label: globalThis.__accountTest.label});`,
  "firebase/auth": `export const GoogleAuthProvider = {credential: token => token}; export const signInWithCredential = async () => {const h=globalThis.__accountTest; h.sdk.currentUser=h.user;h.saved=true;h.listener?.(h.user);return {user:h.user};}; export const onAuthStateChanged = (_, fn) => {queueMicrotask(() => fn(globalThis.__accountTest.sdk.currentUser));return () => {};}; export const onIdTokenChanged = (_, fn) => {const h = globalThis.__accountTest; h.listener = fn; queueMicrotask(() => fn(h.sdk.currentUser)); return () => {};}; export const signOut = async () => {const h = globalThis.__accountTest; h.signouts++; h.sdk.currentUser = null; h.saved = false; h.enabled = false; h.listener?.(null);};`,
};
const output = await build({
  stdin: {contents:'export * from "./src/core/firebase-account"; export {AccountPanel} from "./src/core/AccountPanel";',resolveDir:fileURLToPath(new URL("../",import.meta.url)),loader:"ts"},
  write: false,
  bundle: true,
  format: "esm",
  platform: "node",
  plugins: [
    {
      name: "services",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) =>
          mocks[args.path] ? { path: args.path, namespace: "test" } : undefined,
        );
        b.onLoad({ filter: /.*/, namespace: "test" }, (args) => ({
          contents: mocks[args.path],
          loader: "js",
        }));
      },
    },
  ],
});
let serial = 0;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
async function harness() {
  const h = {
    native: { epoch: "guest", uid: null },
    view: { epoch: "guest", uid: null },
    state: {
      loading: true,
      booting: true,
      uid: null,
      syncRemembered: false,
      error: "",
    },
    label: "main",
    saved: true,
    enabled: true,
    expired: false,
    events: [],
    signouts: 0,
    tokenCalls: [],
    flush: async () => {},
    refresh: async () => {},
    sync: async () => {},
    google: async () => "google-id-token",
    panelCleanups: [],
    verify: async () => {},
  };
  h.user = {
    uid: "user",
    getIdToken: async (force) => {
      h.tokenCalls.push(force);
      return "verified-token";
    },
  };
  h.sdk = { currentUser: h.user, authStateReady: async () => {} };
  h.auth = async () => h.sdk;
  h.invoke = async (command, args = {}) => {
    h.events.push(command);
    switch (command) {
      case "firebase_config_status":return {projectId:"test",desktopConfigured:true};
      case "firebase_begin_google":return {id:"test-attempt",authorizationUrl:"https://accounts.google.com/o/oauth2/v2/auth?state=test"};
      case "firebase_finish_google":return h.google();
      case "firebase_cancel_google":return;
      case "core_session":
        return { ...h.native };
      case "core_authenticate":
        await h.verify();
        assert.equal(args.token, "verified-token");
        assert.equal(args.session, h.native.epoch);
        h.native = { epoch: "authenticated", uid: "user" };
        return { ...h.native };
      case "core_sign_out":
        assert.equal(args.session, h.native.epoch);
        h.native = { epoch: "signed-out", uid: null };
        return { ...h.native };
      case "session_sync_enabled":
        assert.equal(args.session, h.native.epoch);
        return h.enabled;
      case "session_set_sync":
        assert.equal(args.session, h.native.epoch);
        h.enabled = args.enabled;
        return;
      case "session_forget":
        h.saved = false;
        return;
      default:
        throw new Error(`unexpected ${command}`);
    }
  };
  globalThis.__accountTest = h;
  globalThis.window = new EventTarget();
  const api = await import(
    `data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString("base64")}#${++serial}`
  );
  return { h, api };
}
test("restoration verifies a freshly refreshed token before opening the account and resuming sync", async () => {
  const { h, api } = await harness();
  await api.initializeTokenRefresh();
  assert.deepEqual(h.tokenCalls, [true]);
  assert.ok(
    h.events.indexOf("core_authenticate") < h.events.indexOf("sync-start"),
  );
  assert.equal(h.native.uid, "user");
  assert.equal(h.state.uid, "user");
  assert.equal(h.state.loading, false);
  assert.equal(h.state.booting, false);
  assert.equal(h.state.syncRemembered, true);
});
test("failed online verification leaves credentials intact and permits a later retry", async () => {
  const { h, api } = await harness();
  h.verify = async () => {
    throw new Error("offline");
  };
  await api.initializeTokenRefresh();
  assert.equal(h.native.uid, null);
  assert.equal(h.saved, true);
  assert.equal(h.signouts, 0);
  assert.equal(h.events.includes("sync-start"), false);
  assert.equal(h.state.booting, true);
  assert.ok(h.state.error);
  h.verify = async () => {};
  await api.restoreSavedAccount();
  assert.equal(h.state.booting, false);
  assert.equal(h.state.error, "");
  assert.equal(h.native.uid, "user");
});
test("a failed token refresh is reverified on reconnect and resumes remembered sync", async () => {
  const { h, api } = await harness();
  await api.initializeTokenRefresh();
  h.events.length = 0;
  h.verify = async () => { throw Error("temporarily offline"); };
  h.listener(h.user);
  await tick();
  assert.equal(h.events.filter(value => value === "sync-stop").length,1);
  assert.match(h.state.error,/검증을 갱신하지 못했습니다/);
  assert.equal(h.native.uid,"user");

  h.verify = async () => {};
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("focus"));
  await tick();
  assert.equal(h.events.filter(value => value === "core_authenticate").length,2);
  assert.equal(h.events.filter(value => value === "sync-retry").length,1);
  assert.equal(h.state.error,"");
  h.listener(h.user);
  await tick();
  assert.equal(h.events.filter(value => value === "sync-retry").length,1);
});
test("a refresh recovery cannot restart sync after the user disables it", async () => {
  const { h, api } = await harness();
  await api.initializeTokenRefresh();
  h.expired = true;
  const invoke = h.invoke, began = deferred(), result = deferred();
  h.invoke = async (command, args) => {
    if (command === "session_sync_enabled") {
      began.resolve();
      await result.promise;
      return true; // Stale result issued before the user turned sync off.
    }
    return invoke(command,args);
  };
  window.dispatchEvent(new Event("focus"));
  await began.promise;
  await api.disableSavedSync();
  result.resolve();
  await tick();
  assert.equal(h.events.includes("sync-retry"),false);
  assert.equal(h.state.syncRemembered,false);
  assert.equal(h.enabled,false);
});
test("a stale token verification error cannot stop sync or report an error after the user changes scope", async () => {
  const { h, api } = await harness();
  await api.initializeTokenRefresh();
  const began = deferred(), failed = deferred();
  h.verify = async () => {
    began.resolve();
    await failed.promise;
    throw Error("stale verification");
  };
  h.listener(h.user);
  await began.promise;
  await api.continueWithoutLogin();
  const stops = h.events.filter(value => value === "sync-stop").length;
  failed.resolve();
  await tick();
  assert.equal(h.events.filter(value => value === "sync-stop").length,stops);
  assert.equal(h.state.uid,null);
  assert.equal(h.state.error,"");
});
test("a remembered stop remains stopped on the next launch", async () => {
  const { h, api } = await harness();
  h.enabled = false;
  await api.initializeTokenRefresh();
  assert.equal(h.native.uid, "user");
  assert.equal(h.events.includes("sync-start"), false);
  await api.enableSavedSync();
  assert.equal(h.enabled, true);
  assert.equal(h.state.syncRemembered, true);
  await api.disableSavedSync();
  assert.equal(h.enabled, false);
  assert.equal(h.state.syncRemembered, false);
  h.events.length = 0;
  await api.restoreSavedAccount();
  assert.equal(h.events.includes("sync-start"), false);
});
test("logout during verification cannot reactivate a stale account or resume its sync", async () => {
  const { h, api } = await harness(),
    verification = deferred();
  h.verify = () => verification.promise;
  const restoring = api.restoreSavedAccount();
  await tick();
  const logout = api.signOutFirebase();
  verification.resolve();
  await Promise.all([restoring, logout]);
  assert.equal(h.native.uid, null);
  assert.equal(h.view.uid, null);
  assert.equal(h.saved, false);
  assert.equal(h.enabled, false);
  assert.equal(h.events.includes("sync-start"), false);
  assert.equal(h.state.booting, false);
});
test("continue without login retains the saved session but exposes only the guest store", async () => {
  const { h, api } = await harness();
  await api.initializeTokenRefresh();
  await api.continueWithoutLogin();
  assert.equal(h.saved, true);
  assert.equal(h.native.uid, null);
  assert.equal(h.state.uid, null);
  assert.equal(h.state.booting, false);
});
test("note windows never load saved credentials or restore the account", async () => {
  const { h, api } = await harness();
  h.label = "note-1";
  h.auth = async () => {
    throw new Error("note window requested credentials");
  };
  await api.initializeTokenRefresh();
  assert.equal(h.state.booting, false);
  assert.equal(h.events.length, 0);
});
test("an empty secure store enters the app without network authentication", async () => {
  const { h, api } = await harness();
  h.sdk.currentUser = null;
  await api.initializeTokenRefresh();
  assert.equal(h.state.booting, false);
  assert.equal(h.events.includes("core_authenticate"), false);
});
test("security-store failures are visible and never activate an account", async () => {
  const { h, api } = await harness();
  h.auth = async () => {
    throw new Error("cannot decrypt");
  };
  await api.initializeTokenRefresh();
  assert.equal(h.state.booting, true);
  assert.ok(h.state.error);
  assert.equal(h.native.uid, null);
  assert.equal(h.events.includes("sync-start"), false);
});

test("choosing guest mode during a slow verification invalidates it immediately", async () => {
  const { h, api } = await harness(),
    verification = deferred();
  h.verify = () => verification.promise;
  const restoring = api.restoreSavedAccount();
  await tick();
  await api.continueWithoutLogin();
  assert.equal(h.state.booting, false);
  assert.equal(h.native.uid, null);
  verification.resolve();
  await restoring;
  assert.equal(h.native.uid, null);
  assert.equal(h.events.includes("sync-start"), false);
  assert.equal(h.saved, true);
});


test("account-panel unmount during the native session refresh must not cancel a completed Google login",async()=>{
  const {h,api}=await harness();h.sdk.currentUser=null;
  api.AccountPanel({onClose:()=>{}});
  h.refresh=async()=>{for(const cleanup of h.panelCleanups.splice(0))cleanup();await tick();};
  await api.signInGoogle();
  assert.equal(h.state.uid,"user");assert.equal(h.view.uid,"user");assert.equal(h.native.uid,"user");
  assert.equal(h.sdk.currentUser,h.user);assert.equal(h.saved,true);assert.equal(h.signouts,0);
  assert.equal(h.state.loading,false);assert.equal(h.state.error,"");
});
test("a restored sync failure cannot undo successful interactive Google authentication",async()=>{
  const {h,api}=await harness();h.sdk.currentUser=null;
  h.sync=async()=>{throw Error("permission denied");};
  await api.signInGoogle();
  assert.equal(h.state.uid,"user");assert.equal(h.sdk.currentUser,h.user);
  assert.equal(h.saved,true);assert.equal(h.signouts,0);assert.match(h.state.error,/동기화/);
});
test("explicit login cancellation while Google is open still prevents native activation",async()=>{
  const {h,api}=await harness();h.sdk.currentUser=null;const response=deferred();h.google=()=>response.promise;
  const signing=api.signInGoogle();const rejected=assert.rejects(signing,/취소/);
  await tick();await api.cancelGoogleLogin();response.resolve("google-id-token");await rejected;
  assert.equal(h.events.includes("core_authenticate"),false);assert.equal(h.sdk.currentUser,null);assert.equal(h.state.loading,false);
});
