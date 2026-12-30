import {useState} from "react";
type Item={id:string;title:string;text?:string;url?:string;check?:boolean;counter?:boolean};
type Feature={id:string;title:string;icon:string;version:number;items:Item[]};
export type MenuEntry=Pick<Feature,"id"|"title"|"icon">;
const key="archive.feature.list.v1";
export function listFeatures():Feature[]{
 try{const items=JSON.parse(localStorage.getItem(key)||"[]");return Array.isArray(items)?items:[]}catch{return []}
}
export function readMenu():MenuEntry[]{
 try{const menu=JSON.parse(localStorage.getItem("archive.pack.menu")||"[]");return Array.isArray(menu)?menu:[]}catch{return []}
}
export function publishMenu(hasMap:boolean){
 const menu:MenuEntry[]=listFeatures().map(({id,title,icon})=>({id,title,icon}));
 if(hasMap)menu.unshift({id:"drive",title:"드라이브",icon:"🚙"});
 try{localStorage.setItem("archive.pack.menu",JSON.stringify(menu))}catch{}
 window.dispatchEvent(new CustomEvent("archive-pack-menu",{detail:menu}));
 (window as any).webkit?.messageHandlers?.driveVoice?.postMessage({menu:JSON.stringify(menu)});
}
function validate(value:unknown):Feature{
 const p=value as Feature;
 const valid=(s:string)=>typeof s==="string"&&/^[a-z0-9][a-z0-9._-]{0,63}$/.test(s);
 const label=(s:string,n:number)=>typeof s==="string"&&s.trim().length>0&&s.length<=n;
 if(!p||!valid(p.id)||["drive","packs"].includes(p.id)||!label(p.title,40)||!label(p.icon,12)||!Number.isSafeInteger(p.version)||p.version<1||!Array.isArray(p.items)||p.items.length>1000)throw Error("팩 정보나 버전이 올바르지 않습니다.");
 const ids=new Set<string>();
 const items=p.items.map(i=>{
   if(!i||!valid(i.id)||ids.has(i.id)||!label(i.title,150)||i.text!==undefined&&!label(i.text,5000)||i.check!==undefined&&typeof i.check!=="boolean")throw Error("중복되거나 잘못된 항목입니다.");
   if(i.counter!==undefined && typeof i.counter!=="boolean")throw Error("카운터 설정을 확인하세요.");
   ids.add(i.id);
   if(i.url!==undefined){
     if(!label(i.url,2000))throw Error("링크 오류");
     const u=new URL(i.url);
     if(u.protocol!=="https:"||u.username||u.password)throw Error("HTTPS 링크만 지원합니다.");
   }
   return {id:i.id,title:i.title,text:i.text,check:i.check,counter:i.counter,url:i.url};
 });
 return {id:p.id,title:p.title,icon:p.icon,version:p.version,items};
}
export async function installFeature(file:File){
 if(file.size>1000000)throw Error("기능 팩은 1MB까지 지원합니다.");
 const p=validate(JSON.parse((await file.text()).replace(/^\uFEFF/,"")));
 const all=listFeatures(),old=all.find(i=>i.id===p.id);
 if(old&&p.version<=old.version)throw Error("이미 같은 버전이나 더 높은 버전이 설치되어 있습니다.");
 if(!old&&all.length>=60)throw Error("기능 팩은 최대 60개까지 설치할 수 있습니다.");
 if(!window.confirm((old?old.title+" 업데이트":"새 팩 추가")+"\n"+p.icon+" "+p.title+" · v"+p.version+" · "+p.items.length+"개 항목"))return "취소했습니다.";
 localStorage.setItem(key,JSON.stringify(old?all.map(i=>i.id===p.id?p:i):[...all,p]));
 return p.title+" 적용 완료";
}
export function FeatureList({changed,open}:{changed:()=>void;open:(id:string)=>void}){
 const [query,search]=useState("");
 const packs=listFeatures();
 const shown=packs.filter(p=>p.title.toLowerCase().includes(query.trim().toLowerCase())||p.id.includes(query.trim().toLowerCase()));
 return <>
  <h3>설치된 기능 · {packs.length}</h3>
  {packs.length>0 && <input type="search" placeholder="팩 검색" aria-label="팩 검색" value={query} onChange={e=>search(e.target.value)}/>}
  {!packs.length && <article>아직 설치한 기능이 없어요.<p>체크리스트, 자료 모음, 링크 등 원하는 기능을 .apack 파일로 추가하세요.</p></article>}
  {!!packs.length && !shown.length && <p>검색 결과가 없습니다.</p>}
  {shown.map(p=><article className="pack-row" key={p.id}>
   <button className="pack-open" onClick={()=>open(p.id)}><strong>{p.icon} {p.title}</strong><small>버전 {p.version} · 항목 {p.items.length}개</small></button>
   <button className="pack-danger" aria-label={p.title+" 삭제"} onClick={()=>{
     if(!window.confirm(p.title+" 팩과 이 기기의 사용 기록을 삭제할까요?"))return;
     localStorage.setItem(key,JSON.stringify(listFeatures().filter(i=>i.id!==p.id)));
     localStorage.removeItem("archive.check."+p.id);localStorage.removeItem("archive.count."+p.id);changed();
   }}>삭제</button>
  </article>)}
 </>
}
export function FeaturePage({id,manage}:{id:string;manage:()=>void}){
 const p=listFeatures().find(i=>i.id===id);
 const checkKey="archive.check."+id;
 const countKey="archive.count."+id;
 const [counts,setCounts]=useState<Map<string,number>>(()=>{
  try{return new Map(JSON.parse(localStorage.getItem(countKey)||"[]"))}catch{return new Map()}
 });
 function step(item:Item,by:number){
   const next=new Map(counts);
   next.set(item.id,Math.max(0,Math.min(999999,(counts.get(item.id)||0)+by)));
   try{localStorage.setItem(countKey,JSON.stringify([...next]));setCounts(next)}
   catch{report("기록을 저장할 공간이 부족합니다.")}
 }
 const [checks,update]=useState<Set<string>>(()=>{try{return new Set(JSON.parse(localStorage.getItem(checkKey)||"[]"))}catch{return new Set()}});
 const [query,search]=useState("");
 const [error,report]=useState("");
 async function link(url:string){
   if(!window.confirm("외부 브라우저에서 열까요?\n"+url))return;
   try{const bridge=(window as any).webkit?.messageHandlers?.driveVoice;
   if(bridge)bridge.postMessage({url});else await (window as any).archiveOpenHttps(url)}
   catch{report("링크를 열지 못했습니다. "+url)}
 }
 return <div className="pack-shell"><section>
 <button onClick={manage}>팩 관리</button><h2>{p?.icon} {p?.title??"팩을 찾지 못했습니다."}</h2>
 <input type="search" placeholder="팩 안에서 검색" value={query} onChange={e=>search(e.target.value)}/>
 {error&&<p role="alert">{error}</p>}
 {p?.items.filter(i=>(i.title+" "+(i.text??"")).toLowerCase().includes(query.toLowerCase())).map(i=>
 <article key={i.id}><label>{i.check&&<input type="checkbox" checked={checks.has(i.id)} onChange={e=>{
 const next=new Set(checks);if(e.target.checked)next.add(i.id);else next.delete(i.id);
 try{localStorage.setItem(checkKey,JSON.stringify([...next]));update(next)}catch{report("체크 기록을 저장하지 못했습니다.")}
 }}/>} <b>{i.title}</b></label>{i.text&&<p style={{whiteSpace:"pre-wrap"}}>{i.text}</p>}
 {i.counter && <div className="pack-row">
   <button aria-label={i.title+" 감소"} disabled={!counts.get(i.id)} onClick={()=>step(i,-1)}>−</button>
   <output aria-live="polite">{counts.get(i.id)||0}</output>
   <button aria-label={i.title+" 증가"} onClick={()=>step(i,1)}>＋</button>
 </div>}
 {i.url&&<button onClick={()=>void link(i.url!)}>{new URL(i.url).hostname} ↗</button>}</article>)}
 </section></div>
}
