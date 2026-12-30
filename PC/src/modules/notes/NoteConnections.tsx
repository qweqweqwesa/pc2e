import {useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {isDesktop} from "../../lib/desktop";
import {Modal} from "../../components/Controls";
import {isNote,type Note} from "../../lib/model";
import type {RichNode} from "../../lib/rich-document";
import {getNotes} from "../../lib/store";
import {repository} from "../../core/repository";
import {collectionStore,flushData} from "../../core/data-store";
import {today,validateCalendarRecord} from "../../lib/calendar";
function links(node:RichNode|null|undefined,id:string):boolean{
  return !!node&&((node.type==="noteReference"&&node.attrs?.noteId===id)||!!node.content?.some(n=>links(n,id)));
}
function changed(before:string,after:string){
  let i=0;
  while(i<before.length&&before[i]===after[i])i++;
  let j=0;
  while(j<before.length-i&&j<after.length-i&&before[before.length-j-1]===after[after.length-j-1])j++;
  return [before.slice(i,before.length-j).slice(0,700),after.slice(i,after.length-j).slice(0,700)];
}
type Version={created:number;note:Note};
export function NoteConnections({note,close,restore,notice}:{note:Note;close:()=>void;restore:(value:Partial<Note>)=>void;notice:(msg:string)=>void}){
  const [versions,setVersions]=useState<Version[]>(),[busy,setBusy]=useState(false),[date,pick]=useState(today());
  const from=getNotes().filter(n=>!n.deleted&&!n.locked&&n.id!==note.id&&links(n.bodyDocument,note.id));
  const epoch=repository.session().epoch;
  async function load(){
    setBusy(true);
    try{
      await flushData();
      const data=await invoke<Version[]>("core_note_versions",{id:note.id,session:epoch});
      if(epoch===repository.session().epoch)setVersions(data.filter(x=>isNote(x.note)&&!x.note.locked));
    }catch(e){notice(String(e))}finally{setBusy(false)}
  }
  return <Modal title="메모 연결 및 복구" onClose={close}>
    <div className="module-manager">
      <h3>이 메모를 참조하는 메모 {from.length}개</h3>
      {from.map(n=><button key={n.id} onClick={()=>{close();window.dispatchEvent(new CustomEvent("archive:open-note",{detail:n.id}))}}>{n.title||"제목 없음"}</button>)}
      <h3>이 제목으로 종일 일정 만들기</h3>
      <input type="date" value={date} onChange={e=>pick(e.target.value)}/>
      <button disabled={note.deleted} onClick={()=>{
        try{
          const event={id:crypto.randomUUID(),date,title:note.title.trim()||"메모",allDay:true};
          validateCalendarRecord(event);
          collectionStore("event").create(event);
          close();notice("일정을 추가했습니다.");
        }catch(e){notice(String(e))}
      }}>일정 추가</button>
      {isDesktop&&<><h3>저장된 백업에서 복구</h3>
        <button disabled={busy||note.deleted} onClick={()=>void load()}>{busy?"불러오는 중":"이전 버전 확인"}</button>
        <p>최근 DB 사본 40개에서 최대 12개를 표시합니다. 제목과 본문만 복원하며 첨부 구성이 다르면 복원할 수 없습니다.</p>
        {versions?.length===0&&<p>복원할 수 있는 사본이 없습니다.</p>}
        {versions?.map(({created,note:old},i)=>{
          const [a,b]=changed(old.body,note.body);
          const same=JSON.stringify(old.attachments??[])===JSON.stringify(note.attachments??[]);
          return <details key={i}><summary>{new Date(created*1000).toLocaleString()} · {old.title}</summary>
            <p>이전 본문 차이 · {a||"없음"}</p><p>현재 본문 차이 · {b||"없음"}</p>
            <button disabled={!same||note.deleted} onClick={()=>{
              if(confirm("이 제목과 본문으로 복원할까요?"))restore({title:old.title,body:old.body,bodyDocument:old.bodyDocument??null})
            }}>이 버전으로 복원</button>
          </details>
        })}
      </>}
    </div>
  </Modal>
}
