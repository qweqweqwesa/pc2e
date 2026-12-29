import {Icon} from "../components/Icon";
import {useEffect,useState,useRef} from "react";
import {invoke} from "@tauri-apps/api/core";
import {repository} from "../core/repository";
import type {MusicState} from "./Music";
import {PhoneSettings} from "./PhoneSettings";
import {MusicBridge} from "./music/MusicBridge";
import "./local-share.css";
type Offer={syncRoot:string|null;image:string;names:string[];size:number;folder:string|null;pin:string;fingerprint:string;visible:boolean};
type Status={count:number;status:string;pending:null|{id:string;text:string}};
export function LocalShare({music}:{music:MusicState}){
  const alive=useRef(true);
  const [history,record]=useState<string[]>([]);
  const [past,showPast]=useState(false);
  const count=useRef(0);
  const [tab,show]=useState(0);
  const [checking,setChecking]=useState(true);
  const [choices,setChoices]=useState<string[]>([]),[ip,select]=useState("");
  const [offer,set]=useState<Offer|null>(null),[message,tell]=useState(""),[busy,wait]=useState(false);
  const [syncFolder,enableSync]=useState(false);
  const [receive,allow]=useState(true),[state,update]=useState<Status|null>(null);
  useEffect(()=>{
    alive.current=true;
    let active=true;
    void invoke<string[]>("lan_addresses").then(v=>{if(active){setChoices(v);select(v[0]??"")}}).catch(e=>{if(active)tell(String(e))}).finally(()=>{if(active)setChecking(false)});
    return ()=>{active=false;alive.current=false;void invoke("lan_stop").catch(()=>{})};
  },[]);
  useEffect(()=>{
    if(!offer)return;
    let live=true,loading=false;
    const poll=()=>{if(loading)return;loading=true;void invoke<Status>("lan_state",{queue:null})
      .then(s=>{if(live){
        if(s.count>count.current){
          const entry=new Date().toLocaleTimeString("ko-KR")+" · "+(s.count-count.current)+"개 수신 · "+s.status;
          record(rows=>[entry,...rows].slice(0,50));count.current=s.count
        }
        update(s)
      }})
      .catch(()=>{if(live){set(null);tell("연결이 종료되었습니다.")}}).finally(()=>{loading=false})};
    poll();
    const timer=setInterval(poll,1200);
    return ()=>{live=false;clearInterval(timer)};
  },[offer]);
  async function decide(decision:boolean){
    try{update(await invoke<Status>("lan_state",{decision,request:state?.pending?.id}))}catch(e){tell(String(e))}
  }
  async function open(mode:"files"|"music"|"receive"){
    wait(true);tell("");update(null);
    try{
      const tracks=mode==="music"?[...new Set(music.queue.slice(Math.max(0,music.index),Math.max(0,music.index)+500).map(t=>t.trackId))]:[];
      const next=await invoke<Offer|null>("lan_offer",{ip,send:mode==="files",receive,syncFolder,tracks,session:repository.session().epoch});
      if(!alive.current&&next){await invoke("lan_stop");return}
      count.current=0;set(next);
    }catch(e){tell(String(e))}finally{wait(false)}
  }
  // Native adaptation of LocalSend v1.19.1 HomePage, ReceiveTab and SendTab (Apache-2.0).
  return <div className="send-layout"><nav aria-label="파일 전송">
    {["받기","보내기","설정"].map((name,i)=><button key={name} aria-pressed={tab===i} disabled={busy||!!offer} onClick={()=>{show(i);showPast(false)}}>
      <span><Icon name={i===0?"download":i===1?"upload":"gear"}/></span>{name}</button>)}
  </nav><section className="archive-peer">
    <header><b>{offer?"연결 대기 및 전송":["받기","보내기","설정"][tab]}</b><button aria-expanded={past} onClick={()=>showPast(!past)}><Icon name="recent"/> 수신 기록</button></header>
    {past&&<aside>{history.length?history.map((h,i)=><div key={i}>{h}</div>):"이 화면에서 받은 파일이 없습니다."}</aside>}
    {!offer?<>{tab===0&&<div className="peer-beacon">
        <div className="receive-symbol"><Icon name="download" scale="artwork"/></div>
        <h2>Archive PC</h2><small role="status">{checking?"주소 확인 중":!ip?"연결할 네트워크가 없습니다":busy?"연결 준비 중":receive?"받기 시작을 누르면 기기에서 연결할 수 있습니다":"받기가 꺼져 있습니다"}</small><div className="peer-ip">{ip?"#"+ip.split(".").at(-1) :checking?"연결 확인 중":"오프라인"}</div>
        <p>{ip}</p><button disabled={!ip||busy||!receive} onClick={()=>void open("receive")}>받기 시작</button>
        {!receive&&<button onClick={()=>show(2)}>설정에서 파일 받기 허용</button>}
      </div>}
      {tab===1&&<><div className="peer-send"><h2>선택</h2>
        <button disabled={!ip||busy} onClick={()=>void open("files")}><Icon name="folder"/> 파일<small>여러 항목 선택</small></button>
        <button disabled={!ip||busy||!music.queue.length} onClick={()=>void open("music")}><Icon name="music"/> 음악<small>현재 곡부터 최대 500곡</small></button>
      </div><h2>주변 기기</h2><p>보낼 파일을 선택하면 같은 Wi-Fi의 iPhone에서 이 PC를 찾을 수 있습니다.</p></>}
      {tab===2&&<>
      {choices.length?<select aria-label="PC 네트워크" value={ip} disabled={busy} onChange={e=>select(e.target.value)}>{choices.map(x=><option key={x}>{x}</option>)}</select>:<p>사설 IPv4 연결이 필요합니다.</p>}
      <label><input type="checkbox" checked={receive} disabled={busy} onChange={e=>allow(e.target.checked)}/> iPhone에서 파일 받기 · 요청마다 승인</label>
      <label><input type="checkbox" checked={syncFolder} disabled={busy} onChange={e=>enableSync(e.target.checked)}/> 자동 양방향 동기화 허용 · 다운로드/Archive Sync</label>
      {syncFolder&&<p>승인한 기기와 이 폴더의 하위 파일을 공유합니다. 삭제는 전파하지 않으며 충돌 시 두 버전을 보존합니다.</p>}
      <button disabled={!ip||busy} onClick={()=>void open("receive")}>기기 연결</button></>}
      <aside>같은 Wi-Fi에서 iPhone의 설정 → 파일 전송을 여세요. 연결 후 QR을 스캔하거나 확인 번호와 PIN을 사용하세요.</aside>
      {!checking&&!ip&&tab!==2&&<p role="status">연결 가능한 PC 주소가 없습니다. Wi-Fi나 유선 연결을 확인하세요.</p>}
      {syncFolder&&tab!==2&&<p>자동 양방향 동기화 켜짐 · 다운로드/Archive Sync</p>}
      {busy&&<p>연결 준비 중…</p>}</>:<>
      <p role="status" className="transfer-status">{state?.pending?"수신 승인 대기":state?.status||(offer.names.length?"상대 기기 연결 대기":"파일 수신 대기")}</p>
      {state?.pending&&<aside role="alert"><strong>수신 요청</strong><p>{state.pending.text}</p>
        <button onClick={()=>void decide(true)}>받기</button><button onClick={()=>void decide(false)}>거절</button></aside>}
      {tab===1&&offer.names.length===0&&<p>다른 파일을 보내려면 현재 공유를 종료하고 파일을 선택하세요.</p>}
      {tab===2&&<p>전송 중에는 연결 설정을 변경할 수 없습니다.</p>}
      <div className="peer-pair"><img src={offer.image} alt="기기 연결 QR 코드"/>
        <div><b>Archive PC · {ip}</b><p>{offer.visible?"iPhone에서 아래 확인 번호를 대조한 후 PIN을 입력하거나 QR을 스캔하세요.":"QR을 스캔하세요."}</p>
        <small>확인 번호 {offer.fingerprint.slice(0,12)}</small><strong>PIN {offer.pin}</strong>
        <p>QR과 PIN은 공유하지 마세요.</p></div></div>
      <details><summary>공유 파일 {offer.names.length}개 · {(offer.size/1048576).toFixed(1)} MiB</summary>
        {offer.names.map((n,i)=><div key={i}>{n}</div>)}</details>
      {offer.syncRoot&&<p>자동 동기화 폴더 · {offer.syncRoot}</p>}
      {(offer.folder||offer.syncRoot)&&<p>PC 수신 {state?.count??0}개 · {state?.status}<br/>{offer.folder}</p>}
      <details><summary>iPhone 화면 설정</summary><PhoneSettings/></details>
      <details><summary>음악 이어 듣기</summary><MusicBridge music={music}/></details>
      <button onClick={()=>void invoke("lan_stop").then(()=>set(null)).catch(e=>tell(String(e)))}>공유 종료</button>
    </>}
    <small>화면을 나가거나 동기화 요청 없이 30분이 지나면 연결이 종료됩니다.</small>
    {message&&<p role="alert">{message}</p>}
    <details><summary>오픈소스 정보</summary><small>LocalSend Core 1.19.1 · Apache 2.0</small></details>
  </section></div>
}
