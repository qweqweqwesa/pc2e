


import {invoke} from "@tauri-apps/api/core";
import {useEffect,useState} from "react";
import type {ModuleId} from "./OtherModules";
import {titles,type Page} from "./Home";
import type {usePower} from "../core/power";
import {isDesktop} from "../lib/desktop";
const manifests=import.meta.glob<{default:{id:ModuleId;name:string;version:string}}>("./*/manifest.json",{eager:true});
const catalog=Object.values(manifests).map(m=>m?.default).filter(m=>m&&Object.hasOwn(titles,m.id));
type Layout={order:Page[];hidden:Page[]};
const storage="archive.modules.layout";
export function readLayout():Layout{
  const ids=(Object.keys(titles) as Page[]).filter(id=>isDesktop||!(id==="drive"||id==="share"));
  try{
    const saved=JSON.parse(localStorage.getItem(storage)||"{}");
    const order=Array.from(new Set<Page>([...(Array.isArray(saved.order)?saved.order:[]),...ids])).filter(id=>ids.includes(id));
    const hidden=order.filter(id=>Array.isArray(saved.hidden)&&saved.hidden.includes(id));
    return {order,hidden:hidden.length===order.length?[]:hidden};
  }catch{return {order:ids,hidden:[]}}
}
export function visibleModules<T extends {id:ModuleId}>(items:T[],l:Layout){
  return items.filter(i=>!l.hidden.includes(i.id)).sort((a,b)=>l.order.indexOf(a.id)-l.order.indexOf(b.id));
}
export function ModulePanel({power,layout,apply,close}:{power:ReturnType<typeof usePower>;layout:Layout;apply:(l:Layout)=>void;close:()=>void}){
  const [p,set]=useState(power.prefs);
  const [l,change]=useState(layout);
  const [error,report]=useState("");
  function move(i:number,d:number){
    const order=l.order.slice();
    [order[i],order[i+d]]=[order[i+d],order[i]];
    change({...l,order});
  }
  function save(sleep=false){
    try{
      const previous=localStorage.getItem(storage);
      localStorage.setItem(storage,JSON.stringify(l));
      try {power.save(p)} catch(error) {
        if(previous===null)localStorage.removeItem(storage);else localStorage.setItem(storage,previous);
        throw error;
      }
      apply(l);close();
    }catch{report("설정을 저장할 수 없습니다. 저장 공간을 확인하세요.");return}
    if(sleep)setTimeout(()=>power.send("sleep"),100);
  }
  return <div className="home-settings">
    <div className="module-manager">
      <div className="home-heading"><h2>모듈 관리</h2></div>
      {error&&<p role="alert">{error}</p>}
      <h3>메뉴 표시와 순서</h3>
      <p>사이드바에서 숨긴 기능도 홈에서 열 수 있습니다. 데이터와 동기화는 유지됩니다.</p>
      {l.order.map((id,i)=>{
        const info={name:titles[id],version:catalog.find(m=>m.id===id)?.version};
        const checked=!l.hidden.includes(id);
        return <div className="module-line" key={id}>
          <label><input type="checkbox" checked={checked} disabled={checked&&l.hidden.length===l.order.length-1}
            onChange={()=>change({...l,hidden:checked?[...l.hidden,id]:l.hidden.filter(x=>x!==id)})}/> {info.name}</label>
          {info.version&&<small>v{info.version}</small>}
          <button disabled={!i} aria-label={info.name+" 위로"} onClick={()=>move(i,-1)}>↑</button>
          <button disabled={i===l.order.length-1} aria-label={info.name+" 아래로"} onClick={()=>move(i,1)}>↓</button>
        </div>
      })}

      <h3>절전 및 게임 모드</h3>
      <label><input type="checkbox" checked={p.reduce} onChange={e=>set({...p,reduce:e.target.checked})}/> 애니메이션 줄이기</label>
      {isDesktop&&<>
        <NativeMeter/>
        <label><input type="checkbox" checked={p.hotkeys} onChange={e=>set({...p,hotkeys:e.target.checked})}/> 전역 단축키 · Ctrl + Alt</label>
        <p>Space 재생 · ← → 곡 이동 · ↑ ↓ 음량 · A 창 열기</p>
        <label><input type="checkbox" checked={p.mediaKeys} onChange={e=>set({...p,mediaKeys:e.target.checked})}/> 키보드 재생·이전·다음 키 사용</label>
        <label><input type="checkbox" checked={p.tray} onChange={e=>set({...p,tray:e.target.checked})}/> 닫기 버튼으로 트레이 절전</label>
        <label><input type="checkbox" checked={p.auto} onChange={e=>set({...p,auto:e.target.checked})}/> 게임 모드 자동 전환</label>
        <label>게임 실행 파일 <input type="text" value={p.games} placeholder="비우면 전체 화면 앱 감지" onChange={e=>set({...p,games:e.target.value})}/></label>
        <label>예외 <input type="text" value={p.except} placeholder="chrome.exe, msedge.exe" onChange={e=>set({...p,except:e.target.value})}/></label>
        <p>이름은 쉼표로 구분합니다. 절전 중에는 기본 오디오 장치와 Rust 디코더를 사용합니다. EQ·크로스페이드·클라우드 동기화와 정기 백업은 쉬었다가 창을 열면 돌아옵니다. 종료는 트레이 메뉴에서 선택하세요.</p>
      </>}
      <footer><button onClick={close}>취소</button>
        {isDesktop&&<button onClick={()=>save(true)}>저장 후 초절전</button>}<button className="primary" onClick={()=>save()}>저장</button></footer>
    </div>
  </div>;
}

function NativeMeter(){
  const [label,render]=useState("측정 중");
  useEffect(()=>{
    let last=0,at=0,ended=false;
    const read=async()=>{
      try{
        const [ticks,bytes,cores]=await invoke<[number,number,number]>("process_sample");
        const now=performance.now();
        if(ended)return;
        const cpu=at&&now>at?((ticks-last)/10000/(now-at)/cores*100).toFixed(2)+"%":"…";
        render("CPU "+cpu+" · 메모리 "+(bytes/1048576).toFixed(1)+" MiB");
        last=ticks;at=now;
      }catch{if(!ended)render("측정 불가")}
    };
    void read();const timer=setInterval(read,2000);
    return ()=>{ended=true;clearInterval(timer)};
  },[]);
  return <p>Rust 프로세스 · {label}<br/>WebView2의 별도 프로세스는 포함되지 않습니다.</p>;
}
