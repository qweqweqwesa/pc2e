import {useState} from "react";
import {invoke} from "@tauri-apps/api/core";

const names:Record<string,string>={home:"홈",music:"음악",records:"감상기록",notes:"메모",today:"오늘",player:"재생 중",library:"보관함",calendar:"일정",tools:"도구"};
const initial={version:1,theme:"default",accent:"default",font:"system",density:"standard",home:true,tools:true,mini:true,
  tabs:["home","music","records","notes"],widgets:["today","player","library","calendar"]};
const key="archive.iphone.profile.v1";
function restore(){
  try{
    const x=JSON.parse(localStorage.getItem(key)||"null");
    if(x?.version===1&&Array.isArray(x.tabs)&&[...x.tabs].sort().join()===[...initial.tabs].sort().join()&&
      Array.isArray(x.widgets)&&x.widgets.every((v:string)=>initial.widgets.includes(v)))return x as typeof initial;
  }catch{ /* Use defaults when local preferences cannot be read. */ }
  return initial;
}
export function PhoneSettings(){
  const [p,set]=useState(restore),[info,tell]=useState("");
  function patch(delta:Partial<typeof initial>){set({...p,...delta});tell("")}
  function order(k:"tabs"|"widgets"){
    const list=p[k];
    function move(i:number,d:number){
      const next=[...list];
      [next[i],next[i+d]]=[next[i+d],next[i]];
      patch({[k]:next});
    }
    return <fieldset><legend>{k==="tabs"?"하단 탭 순서":"홈 위젯 순서"}</legend>
      {list.map((v,i)=><div className="phone-sort" key={v}><span>{names[v]}</span>
        <button disabled={!i} onClick={()=>move(i,-1)} aria-label={names[v]+" 위로"}>↑</button>
        <button disabled={i===list.length-1} onClick={()=>move(i,1)} aria-label={names[v]+" 아래로"}>↓</button>
        {k==="widgets"&&<button disabled={list.length===1} onClick={()=>patch({widgets:list.filter(id=>id!==v)})}>숨김</button>}</div>)}
      {k==="widgets"&&initial.widgets.filter(v=>!list.includes(v)).map(v=><button key={v} onClick={()=>patch({widgets:[...list,v]})}>+ {names[v]}</button>)}
    </fieldset>
  }
  function select(k:"theme"|"accent"|"font"|"density",title:string,options:Record<string,string>){
    return <label>{title} <select value={p[k]} onChange={e=>patch({[k]:e.target.value})}>
      {Object.entries(options).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
  }
  return <details className="phone-profile"><summary>iPhone 화면 설정 · 빌드 없이 변경</summary>
    <p>이 연결에만 공유합니다. iPhone에서 설정을 확인하고 적용하세요.</p>
    {select("theme","테마",{default:"기존 설정",system:"시스템",light:"밝게",dark:"어둡게"})}
    {select("accent","강조색",{default:"기본",blue:"파랑",mint:"민트",orange:"주황",purple:"보라"})}
    {select("font","글자",{system:"기기 설정",small:"작게",large:"크게"})}
    {select("density","목록 간격",{standard:"기본",compact:"좁게",wide:"넓게"})}
    {(["home","mini","tools"] as const).map((k,i)=><label key={k}><input type="checkbox" checked={p[k]} onChange={e=>patch({[k]:e.target.checked})}/>{["홈 탭","미니 플레이어","도구 메뉴"][i]}</label>)}
    {order("tabs")}{p.home&&order("widgets")}
    <button onClick={()=>patch(initial)}>기본값</button>
    <button onClick={async()=>{try{
      await invoke("lan_state",{profile:p});
      tell("공유 중 · iPhone에서 PC 설정 미리보기를 누르세요.");
      try{localStorage.setItem(key,JSON.stringify(p))}catch{tell("공유했지만 PC에 저장하지 못했습니다.")}
    }catch(e){tell(String(e))}}}>설정 공유</button>
    <p role="status">{info}</p>
  </details>
}
