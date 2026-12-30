import { useState } from "react";
import { Modal } from "../components/Controls";
import { SettingsGroup } from "../components/SettingsWindow";
import { useRecordList } from "./data-store";
import { useSyncState } from "./cloud-sync";
import { addDays, occurrences, today, type CalendarEvent } from "../lib/calendar";
import type { JournalEntry } from "../lib/journal";
import { noteSummary, type Note } from "../lib/model";
import type { SearchHit } from "../lib/unified-search";
import type { Track } from "../modules/Music";
import type { PlayStats } from "../lib/smart-playlist";
import "./overview.css";

export function JournalSettingsPanel({onClose,open,tracks=[],stats={}}:{tracks?:Track[];stats?:PlayStats;onClose:()=>void;open?:(hit:SearchHit)=>void}){
  const [saveError,report]=useState("");
  const [notes]=useRecordList<Note>("note");
  const [events]=useRecordList<CalendarEvent>("event");
  const [all]=useRecordList<JournalEntry>("journal");
  const [pick,setPick]=useState("");
  const [year,setYear]=useState(new Date().getFullYear());
  const sync=useSyncState();
  const [cards,show]=useState<string[]>(()=>{
    try{const v=JSON.parse(localStorage.getItem("archive.today.cards")||"[]");return Array.isArray(v)?v:[]}catch{return []}
  });
  const day=today();
  const played=tracks.filter(t=>!t.removedAt&&stats[t.id]?.lastPlayed)
    .sort((a,b)=>stats[b.id].lastPlayed.localeCompare(stats[a.id].lastPlayed)).slice(0,5);
  const agenda=occurrences(events,day,day);
  const upcoming=occurrences(events,addDays(day,1),addDays(day,30))
    .filter(x=>x.event.date>day).sort((a,b)=>a.event.date.localeCompare(b.event.date)).slice(0,5);
  const records=all.filter(x=>!x.deleted);
  const planned=records.filter(x=>x.status==="planned");
  const active=records.filter(x=>x.status==="active");
  const chosen=planned.find(x=>x.id===pick);
  const finished=records.filter(x=>x.completedDate?.startsWith(year+"-") && x.status==="completed");
  const rated=finished.filter(x=>x.rating>0).sort((a,b)=>b.rating-a.rating);
  const recent=notes.filter(x=>!x.deleted&&!x.locked).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5);
  const daily=new Map<string,number>();
  function count(date?:string){if(date?.startsWith(year+"-")){const key=date.slice(0,10);daily.set(key,(daily.get(key)??0)+1)}}
  for(const entry of finished)count(entry.completedDate);
  for(const entry of records)for(const item of (entry.memo??"").matchAll(/\[재감상 (\d{4}-\d{2}-\d{2})\]/g))count(item[1]);
  const series=new Map<string,JournalEntry[]>();
  for(const x of records)for(const tag of x.tags??[])if(tag.startsWith("시리즈:")){
    if(!series.has(tag))series.set(tag,[]);
    series.get(tag)!.push(x);
  }
  function row(kind:SearchHit["kind"],id:string,title:string,date?:string){
    const key=kind+id+(date??"");
    if(!open)return <p key={key}>{title||"제목 없음"}</p>;
    return <button key={key} onClick={()=>open?.({key,kind,id,title,date,detail:"",score:0})}>{title||"제목 없음"}</button>;
  }
  return <Modal title={"오늘 · "+day} onClose={onClose} className="archive-overview">
    <div className="overview-content">
      <p role="status">{sync.error || (sync.ready?"서버 연결됨":sync.running?"연결 중":"로컬 모드")} · 대기 {sync.pending} · 충돌 {sync.conflicts}</p>
      {saveError && <p role="alert">{saveError}</p>}
    <details><summary>표시할 항목</summary>
        {["일정","감상","메모","음악","결산"].map(name=><label key={name}>
          <input type="checkbox" checked={!cards.includes(name)} onChange={()=>{
            const next=cards.includes(name)?cards.filter(x=>x!==name):[...cards,name];
            try { localStorage.setItem("archive.today.cards",JSON.stringify(next));show(next);report(""); } catch {report("표시 설정을 저장하지 못했습니다.");}
          }}/>{name} </label>)}
      </details>
      {!cards.includes("일정")&&<SettingsGroup title="오늘 일정">
        {agenda.length?agenda.map(x=>row("calendar",x.source.id,(x.event.startTime||"종일")+"  "+x.event.title,x.originalDate)):<p>오늘 예정된 일정이 없습니다.</p>}
      </SettingsGroup>}
      {!cards.includes("일정")&&upcoming.length>0 && <SettingsGroup title="다가오는 30일">
        {upcoming.map(x=>row("calendar",x.source.id,"D-"+Math.round((Date.parse(x.event.date)-Date.parse(day))/86400000)+" · "+x.event.title,x.originalDate))}
      </SettingsGroup>}
      {!cards.includes("감상")&&<SettingsGroup title={"감상 중 "+active.length+" · 예정 "+planned.length}>
        {active.slice(0,5).map(x=>row("journal",x.id,x.title+(/^[0-9]+\/[0-9]+$/.test(x.episodes??"")?" · "+x.episodes+"화":"")))}
        {planned.length>0 && <button onClick={()=>setPick(planned[Math.floor(Math.random()*planned.length)].id)}>예정 목록에서 무작위 추천</button>}
        {chosen&&row("journal",chosen.id,chosen.title)}
        {!active.length&&!planned.length&&<p>감상 예정이나 감상 중으로 지정한 작품이 여기에 표시됩니다.</p>}
        {series.size>0&&<details><summary>시리즈 모아보기</summary>
          {Array.from(series,([tag,items])=><details key={tag}><summary>{tag.slice(4)} · {items.length}편</summary>
            {items.map(x=>row("journal",x.id,x.title))}
          </details>)}
        </details>}
      </SettingsGroup>}
      {!cards.includes("메모")&&<SettingsGroup title="최근 메모">
        {recent.length?recent.map(n=>{
          const tasks=n.tasks??[];
          return row("notes",n.id,noteSummary(n).title+(tasks.length?" · 할 일 "+tasks.filter(t=>t.done).length+"/"+tasks.length:""));
        }):<p>최근에 편집한 잠금 해제 메모가 없습니다.</p>}
      </SettingsGroup>}
      {!cards.includes("음악") && <SettingsGroup title="최근 재생">
      {!played.length && <p>아직 재생한 음악이 없습니다.</p>}
        {played.map(t=>row("music",t.id,t.name+" · "+stats[t.id].count+"회"))}
      </SettingsGroup>}
      {!cards.includes("결산")&&<SettingsGroup title="연간 감상 결산">
        <div><button disabled={year<=1900} onClick={()=>setYear(year-1)}>이전</button> {year}년 <button disabled={year>=new Date().getFullYear()} onClick={()=>setYear(year+1)}>다음</button></div>
        <p>완료일 기준 {finished.length}편 · 평균 평점 {rated.length?(rated.reduce((s,x)=>s+x.rating,0)/rated.length).toFixed(1):"—"}</p>
        <p>{Array.from(new Set(finished.map(x=>x.kind)),kind=>kind+" "+finished.filter(x=>x.kind===kind).length).join(" · ")}</p>
        <details><summary>완료 및 재감상 · {daily.size}일</summary>
          <div className="archive-heatmap">
            {Array.from({length:new Date(Date.UTC(year,1,29)).getUTCMonth()===1?366:365},(_,i)=>{
              const key=addDays(year+"-01-01",i),n=daily.get(key)??0;
              return <span key={key} title={key+" · "+n+"편"} className={n>=3?"many":n?"some":""}/>;
            })}
          </div>
        </details>
        {rated.slice(0,10).map((x,i)=>row("journal",x.id,(i+1)+". "+x.title+" · ★ "+x.rating))}
      </SettingsGroup>}
    </div>
  </Modal>;
}
