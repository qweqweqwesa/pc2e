import { useRef, useState, type CSSProperties } from "react";
import { readPreference, savePreference } from "../../lib/appearance";
const defaults=[200,125,125];
const key="songs.columnWeights";
function readSizes():number[]{
  try {
    const v:unknown=JSON.parse(readPreference(key,"null"));
    if(Array.isArray(v) && v.length===3 && v.every(n=>Number.isInteger(n)&&n>=60) && v[0]+v[1]+v[2]===450)return v;
  } catch { /* Invalid preference */ }
  return defaults;
}
const tracks=(sizes:number[])=>sizes.map(n=>"minmax(0,"+n+"fr)").join(" ");
export function useSongWidths(){
  const [sizes,setSizes]=useState(readSizes);
  const drag=useRef<{id:number;x:number;scale:number;host:HTMLElement}|null>(null);
  function commit(next:number[]){
    setSizes(next);
    savePreference(key,JSON.stringify(next));
  }
  function divider(index:number,label:string){
    function adjust(delta:number){
      const next=sizes.slice();
      const change=Math.max(60-next[index],Math.min(next[index+1]-60,Math.round(delta)));
      next[index]+=change;
      next[index+1]-=change;
      return next;
    }
    function move(id:number,x:number,done=false){
      const initial=drag.current;
      if(!initial||initial.id!==id)return;
      const next=adjust((x-initial.x)*initial.scale);
      initial.host.style.setProperty("--song-tracks",tracks(next));
      if(done){drag.current=null;commit(next)}
    }
    return <span role="separator" aria-label={label+" 열 너비"} aria-orientation="vertical"
      aria-valuenow={sizes[index]} aria-valuemin={60} aria-valuemax={sizes[index]+sizes[index+1]-60}
      tabIndex={0} className="song-grip" title="드래그하여 열 너비 조절 · 두 번 클릭하여 초기화"
      onDoubleClick={()=>commit(defaults)}
      onKeyDown={e=>{
        if(e.altKey||e.ctrlKey||e.metaKey||!["ArrowLeft","ArrowRight","Enter"].includes(e.key))return;
        e.stopPropagation();e.preventDefault();
        commit(e.key==="Enter"?defaults:adjust(e.key==="ArrowLeft"?-6:6));
      }}
      onPointerDown={e=>{
        const host=e.currentTarget.closest<HTMLElement>(".music-library");
        const width=e.currentTarget.parentElement?.getBoundingClientRect().width;
        if(!e.isPrimary||e.button!==0||!host||!width)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,scale:sizes[index]/width,host};
      }}
      onPointerMove={e=>move(e.pointerId,e.clientX)}
      onPointerUp={e=>move(e.pointerId,e.clientX,true)}
      onLostPointerCapture={()=>{
        drag.current?.host.style.setProperty("--song-tracks",tracks(sizes));
        drag.current=null;
      }}/>;
  }
  return {style:{"--song-tracks":tracks(sizes)} as CSSProperties,divider};
}
