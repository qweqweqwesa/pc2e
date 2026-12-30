import { Component, type ErrorInfo, type ReactNode } from "react";
import { getDataStatus, useDataStatus,exportPendingDrafts } from "../core/data-store";
import {StartupHome} from "../modules/Home";
import {isDesktop} from "../lib/desktop";

function ReloadButton() {
  const status=useDataStatus();
  return <>{(status.pending>0||status.error)&&<button className="secondary" onClick={exportPendingDrafts}>미저장 초안 내보내기</button>}<button className="secondary" disabled={status.pending>0 || !!status.error}
    onClick={()=>{
      const now=getDataStatus();
      if(!now.pending && !now.error) location.reload();
    }}>새로고침</button></>;
}
export class RecoveryBoundary extends Component<
  { children: ReactNode; scope?:string; onFailure?: () => void; onRetry?:()=>void },
  { failed: boolean; detail:string }
> {
  state = { failed: false, detail:"" };
  static getDerivedStateFromError(error:unknown) {
    const detail=error instanceof Error ? error.stack || error.message : String(error);
    return { failed: true, detail:detail.slice(0,1800) };
  }
  componentDidCatch(error:Error,info:ErrorInfo) {
    console.error("Archive",this.props.scope,error,info.componentStack);
    this.props.onFailure?.();
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if(this.props.scope==="앱 시작"&&!new URLSearchParams(location.search).has("note")){
      return <><StartupHome desktop={isDesktop} message="기능을 선택하면 다시 연결합니다." retry={()=>{
        this.props.onRetry?.();this.setState({failed:false,detail:""});
      }}/><div className="home-retry"><ReloadButton/></div></>;
    }
    return (
      <section className="empty-state" role="alert">
        <p>{this.props.scope ?? "기능"} 연결이 중단되었습니다.</p>
        <details>
          <summary>오류 상세 보기</summary>
          <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"30vh",overflow:"auto",userSelect:"text"}}>{this.state.detail}</pre>
        </details>
        <button
          className="secondary"
          onClick={() => {
            this.props.onRetry?.();
            this.setState({ failed:false,detail:"" });
          }}
        >
          화면 다시 열기
        </button>
        <ReloadButton/>
      </section>
    );
  }
}
