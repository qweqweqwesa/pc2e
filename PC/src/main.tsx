import { AppContextMenu } from "./components/AppContextMenu";
import { StartupNotice } from "./components/StartupSplash";
import { StartupRecovery } from "./components/StartupRecovery";
import { RecoveryBoundary } from "./components/RecoveryBoundary";
import { invoke } from "@tauri-apps/api/core";

import { StrictMode, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
let appModule: Promise<typeof import("./App")> | undefined;
const loadApp = () => (appModule ??= import("./App").catch(error => {
  appModule = undefined;
  throw error;
}));
let App = lazy(loadApp);
function retryStartup() {
  App = lazy(loadApp);
}
import { useAccountState, updateAccount } from "./core/account-state";
import { useDataStatus, refreshSession } from "./core/data-store";
import { startCore } from "./core/startup";
import {StartupHome} from "./modules/Home";
import { isDesktop } from "./lib/desktop";
import "./styles.css";
import "./design/control-tokens.css";
import "./design/shell.css";
import "./design/modules.css";
const IpodRemote = lazy(() =>
  import("./modules/ipod/IpodRemote").then((m) => ({ default: m.IpodRemote })),
);
const restoreSavedAccount = () =>
  import("./core/firebase-account").then((m) => m.restoreSavedAccount());
const forgetSavedLogin = () =>
  import("./core/firebase-account").then((m) => m.forgetSavedLogin());
const continueWithoutLogin = () =>
  import("./core/firebase-account").then((m) => m.continueWithoutLogin());
let mainRevealed = false;
function revealMainWindow() {
  const params=new URLSearchParams(location.search);
  if (!isDesktop || mainRevealed || params.has("note") || params.get("player")==="ipod") return;
  mainRevealed = true;
  void invoke("core_boot_reveal").catch(() => { mainRevealed = false; });
}
function StartupVisible({ children }: { children: ReactNode }) {
  useEffect(revealMainWindow, []);
  return children;
}
function Waiting({message}:{message:string}) {
  const [slow,setSlow]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>setSlow(true),5000);
    return ()=>clearTimeout(timer);
  },[]);
  if(!new URLSearchParams(location.search).has("note")&&new URLSearchParams(location.search).get("player")!=="ipod")
    return <StartupVisible><StartupHome desktop={isDesktop} message={message+" 중 · 선택한 기능은 준비되면 열립니다."}/></StartupVisible>;
  return slow ? <StartupVisible><StartupNotice message={message+" 단계가 지연되고 있습니다."}>
    <p>데이터를 변경하지 않고 응답을 기다리는 중입니다.</p>
  </StartupNotice></StartupVisible> : null;
}
function Root() {
  const state = useDataStatus();
  const account = useAccountState();
  const [loginDelayed, setLoginDelayed] = useState(false);
  useEffect(() => {
    if (!state.ready || !account.booting) return;
    const timer = setTimeout(() => setLoginDelayed(true), 5_000);
    return () => clearTimeout(timer);
  }, [state.ready, account.booting]);

  if (!state.ready) return state.error ?
    <StartupVisible><StartupNotice message={"계정 저장소를 읽지 못했습니다. "+state.error}>
      <button onClick={()=>void refreshSession().catch(()=>{})}>기록 다시 읽기</button>
    </StartupNotice></StartupVisible> : <Waiting message="계정 전환"/>;
  if (account.booting) {
    if (!account.error && !loginDelayed) return <Waiting message="계정 확인"/>;
    return (
      <StartupVisible>
        <StartupNotice message={account.error || "저장된 로그인을 아직 확인하지 못했습니다."}>
          <button disabled={account.loading} onClick={() => void restoreSavedAccount()}>다시 연결</button>
          <button onClick={() => void continueWithoutLogin()}>로그인 없이 계속</button>
          {!account.loading && <button onClick={() => void forgetSavedLogin().catch(() =>
            updateAccount({ error: "저장된 로그인을 지우지 못했습니다. 다시 시도하세요." }),
          )}>저장된 로그인 지우기</button>}
        </StartupNotice>
      </StartupVisible>
    );
  }
  return (
    <Suspense fallback={<Waiting message="화면 불러오기"/>}>
      <StartupVisible>
        <App key={state.epoch} />
      </StartupVisible>
    </Suspense>
  );
}
const root = createRoot(document.getElementById("root")!);
if (new URLSearchParams(location.search).get("player") === "ipod") {
  document.body.dataset.ipodWindow = "";
  root.render(
    <RecoveryBoundary scope="보조 플레이어">
    <Suspense fallback={<Waiting message="플레이어 시작"/>}>
      <IpodRemote />
      <AppContextMenu scope="ipod" />
    </Suspense>
    </RecoveryBoundary>,
  );
} else {
  let stage="시작";
  root.render(<Waiting message={stage}/>);
  void loadApp().catch(() => {});
  void startCore(label=>{
    stage=label;
    root.render(<Waiting message={stage}/>);
  }).then(()=>root.render(
    <StrictMode>
      <RecoveryBoundary scope="앱 시작" onFailure={revealMainWindow} onRetry={retryStartup}>
        <Root />
      </RecoveryBoundary>
    </StrictMode>,
  )).catch(error=>root.render(<StartupVisible><StartupRecovery error={stage+" · "+String(error)} /></StartupVisible>));
}
