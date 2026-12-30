import {lazy,Suspense} from "react";
import "./drive.css";
const DriveSession=lazy(()=>import("./VirtualDrive"));
export default function PackHost({entry}:{entry:string}){
 return <PackGate entry={entry}>{manage=>
   <Suspense fallback={<div className="nav-wait">지도 준비 중…</div>}>
     <DriveSession manage={manage}/>
   </Suspense>
 }</PackGate>
}
import {publishMenu,readMenu,FeatureList,FeaturePage,installFeature} from "./FeaturePacks";
import {useEffect,useState,type ReactNode,type CSSProperties} from "react";
type Pack={file:Blob;index:Record<string,[number,number,boolean]>};
let base:Pack|undefined,extra:Pack|undefined;
function transact(key:string,value?:Pack|null):Promise<Pack|undefined>{
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open("archive-offline-road-packs",1);
  request.onupgradeneeded=()=>request.result.createObjectStore("packs");
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
   const db=request.result;
   try{
    const tx=db.transaction("packs",value!==undefined?"readwrite":"readonly");
    const store=tx.objectStore("packs");
    const op=value===null?store.delete(key):value?store.put(value,key):store.get(key);
    tx.oncomplete=()=>{db.close();resolve(value===null?undefined:(value??op.result))};
    tx.onabort=()=>{db.close();reject(tx.error)};
   }catch(error){db.close();reject(error)}
  };
 });
}
async function parse(file:File):Promise<Pack>{
 const head=await file.slice(0,131072).arrayBuffer();
 if(head.byteLength<131072||new TextDecoder().decode(head.slice(0,8))!=="ARCHMAP1")throw Error("압축을 푼 .amap 파일을 선택하세요.");
 const n=new DataView(head).getUint32(8,true);
 const index:Pack["index"]=JSON.parse(new TextDecoder().decode(head.slice(12,12+n)));
 for(const [off,len] of Object.values(index))if(!Number.isSafeInteger(off)||!Number.isSafeInteger(len)||len<1||off<131072||off+len>file.size)throw Error("지도 팩이 손상되었습니다.");
 if(!index["original/meshes.json"]||(!index["korea.bin"]&&!index["original/detail0.bin"]))throw Error("지원하지 않는 지도입니다.");
 if(index["korea.bin"]&&(!index["original/sheet138.png"]||!index["original/poi-index.json"]||!index["places.json"]||!index["original/links.json"]||!index["original/roads-tier.bin"]))throw Error("기본 지도 자료가 부족합니다.");
 return {file:file.slice(),index};
}
export async function packRead(name:string,binary:boolean,signal?:AbortSignal){
 const pack=extra&&(name==="original/meshes.json"||/^original\/detail[0-9]+\.bin$/.test(name))&&Object.hasOwn(extra.index,name)?extra:base;
 const item=pack?.index[name];
 if(!pack||!item)throw Error("지도 팩에 자료가 없습니다.");
 const [off,len,zip]=item;
 signal?.throwIfAborted();
 const blob=pack.file.slice(off,off+len);
 const data=zip?await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer():await blob.arrayBuffer();
 signal?.throwIfAborted();
 return binary?data:JSON.parse(new TextDecoder().decode(data));
}
const urls=new Map<string,string>();
export function assetUrl(file:string){
 if(!base||!/^[-A-Za-z0-9_.]+\.(png|wav)$/i.test(file))return "";
 const cached=urls.get(file);if(cached)return cached;
 const e=base.index["original/"+file];if(!e)return "";
 const url=URL.createObjectURL(base.file.slice(e[0],e[0]+e[1],file.endsWith(".wav")?"audio/wav":"image/png"));
 urls.set(file,url);return url;
}
function reset(){
 for(const url of urls.values())URL.revokeObjectURL(url);
 urls.clear();
 window.dispatchEvent(new Event("archive-pack-change"));
}
export function PackGate({children,entry}:{entry:string;children:(manage:()=>void)=>ReactNode}){
 const [busy,setBusy]=useState(true),[page,go]=useState(entry),[note,setNote]=useState("");
 const [,refresh]=useState(0);
 const direct=entry!=="drive" && entry!=="packs" && page!=="packs" && page!=="drive";
 const [loaded,setLoaded]=useState(false);
 useEffect(()=>{
  const title=page==="packs" || (page==="drive" && loaded && !base) ?"팩 관리":page==="drive"?"드라이브":readMenu().find(x=>x.id===page)?.title || "기능 팩";
  (window as any).webkit?.messageHandlers?.driveVoice?.postMessage({packTitle:title});
 },[page,loaded]);
 function changed(){publishMenu(!!base);refresh(n=>n+1)}
 useEffect(()=>{
  if(direct)return;
  let active=true;
  void Promise.all([transact("base"),transact("extra")]).then(([a,b])=>{
   if(active){base??=a;extra??=b;changed()}
  }).catch(()=>{if(active)setNote("저장소를 열 수 없습니다. 기기의 저장 공간을 확인하세요.")}).finally(()=>{if(active){setLoaded(true);setBusy(false)}});
  return ()=>{active=false;reset()};
 },[direct]);
 async function install(f:File){
  setBusy(true);
  try{
   if(/\.(apack|json)$/i.test(f.name)){setNote(await installFeature(f));changed();return}
   const pack=await parse(f),core=!!pack.index["korea.bin"];
   if(!core&&!base)throw Error("먼저 Korea.amap을 넣어주세요.");
   if((core?base:extra)&&!window.confirm("기존 지도 팩을 이 파일로 교체할까요?"))return;
   await transact(core?"base":"extra",pack);
   if(core)base=pack;else extra=pack;
   reset();changed();setNote("지도 팩 적용 완료");
  }catch(e){setNote(String(e))}finally{setBusy(false)}
 }
 async function remove(core:boolean){
  if(!window.confirm(core?"기본 지도와 상세 3D를 모두 삭제할까요?":"상세 3D만 삭제할까요?"))return;
  setBusy(true);
  try{
   await transact("extra",null);extra=undefined;
   if(core){await transact("base",null);base=undefined}
   reset();changed();setNote("지도 팩을 삭제했습니다.");
  }catch(e){setNote(String(e))}finally{setBusy(false)}
 }
 if(!direct && (busy || !loaded))return <div className="nav-wait">팩을 확인하고 있습니다…</div>;
 if(page!=="drive"&&page!=="packs")return <FeaturePage key={page} id={page} manage={()=>go("packs")}/>;
 if(page==="packs"||!base)return <div className="pack-shell"><section>
   <h2>팩 관리</h2>
   <p>이 기기에 기능을 추가하거나 업데이트하세요.</p>
   <label className="pack-import">＋ 팩 추가 또는 업데이트
     <input type="file" aria-label="팩 추가 또는 업데이트" onChange={e=>{const f=e.target.files?.[0];if(f)void install(f)}}/>
   </label>
   <small>기능 .apack · 지도 .amap · 같은 ID의 상위 버전으로 업데이트</small>
   {note && <p role="status">{note}</p>}
   <FeatureList changed={changed} open={go}/>
   <details open={!!base}><summary>지도와 내비게이션 · {base?"설치됨":"미설치"}</summary>
    {base?<div className="pack-row"><button onClick={()=>go("drive")}>드라이브 열기</button><button className="pack-danger" onClick={()=>void remove(true)}>지도 삭제</button></div>:<p>기본 지도는 Korea.amap을 선택하세요.</p>}
    {extra?<div className="pack-row">상세 3D<button className="pack-danger" onClick={()=>void remove(false)}>삭제</button></div>:<p>상세 도로는 Korea-3D.amap을 추가하세요.</p>}
   </details>
 </section></div>;
 return <div style={{height:"100%","--sheet2":"url("+assetUrl("sheet2.png")+")","--sheet14":"url("+assetUrl("sheet14.png")+")","--sheet77":"url("+assetUrl("sheet77.png")+")"} as CSSProperties}>{children(()=>go("packs"))}</div>;
}
