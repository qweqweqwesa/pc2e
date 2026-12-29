import {syncErrorCode,syncErrorMessage,retryableSyncError} from "./sync-errors";
import { createFirestoreFiles } from "./firestore-files";
import type { Auth } from "firebase/auth";
import { repository, type Session, type SyncRecord } from "./repository";
import {
  AttachmentTransfers,
} from "./attachment-transfers";
import {
  cacheNoteFile,
  readNoteFileBlob,
  registerNoteFileDownloader,
  noteFileOwner,
} from "./note-files";
import { attachmentSyncChanged, setAttachmentState } from "./attachment-status";
import { isNote } from "../lib/model";
import { registerMainFileServer } from "./note-file-broker";
export async function createAttachmentSync(
  auth: Auth,
  session: Session,
  valid: () => boolean,
) {
  const uid = session.uid;
  if (!uid || auth.currentUser?.uid !== uid || /[/.\u0000-\u001f]/.test(uid))
    throw Error("첨부 파일 계정 검증 오류");
  const owner = noteFileOwner(session);
  const remote=createFirestoreFiles(auth,valid);
  const transfers = new AttachmentTransfers(
    owner,
    {
      read: (file) => readNoteFileBlob(file, owner),
      cache: (file, blob, signal) => cacheNoteFile(file, blob, owner, signal),
    },
    remote,
    () => valid() && auth.currentUser?.uid === uid,
    setAttachmentState,
  );
  const unregister = registerNoteFileDownloader(
    async (file, requestedOwner) => {
      if (requestedOwner !== owner)
        throw Error("첨부 파일 계정이 변경되었습니다.");
      await transfers.ensureLocal(file);
    },
  );
  const generation = attachmentSyncChanged();
  const unregisterServer = registerMainFileServer((file) =>
    transfers.ensureLocal(file),
  );
  // Store only IDs. Reload the latest account-scoped note on recovery.
  const key="archive.pendingFiles.1."+uid;
  const pending=new Map<string,string>();
  const files=new Map<string,string[]>();
  try {
    for(const [id,v,ids] of JSON.parse(localStorage.getItem(key)||"[]"))
      if(typeof id==="string" && typeof v==="string" && Array.isArray(ids)){pending.set(id,v);files.set(id,ids);}
  } catch { /* local storage may be unavailable */ }
  function save(){
    try {
      const data=JSON.stringify([...pending].map(([id,v])=>[id,v,files.get(id)]));
      localStorage.setItem(key,data);
      return localStorage.getItem(key)===data;
    } catch {return false}
  }
  let retryTimer:ReturnType<typeof setTimeout>|undefined;
  let retryDelay=5000;
  function retryLater(){
    if(stopped||quotaBlocked||!valid()||retryTimer!==undefined)return;
    retryTimer=setTimeout(()=>{
      retryTimer=undefined;
      if(!stopped&&!quotaBlocked&&valid())void resume();
    },retryDelay);
    retryDelay=Math.min(retryDelay*2,300000);
  }
  let stopped=false;
  let allowLarge=false;
  let quotaBlocked=false;
  const active=new Set<string>();
  const rerun=new Set<string>();
  async function send(id:string,v:string,data:unknown) {
    if(stopped || !valid() || active.has(id) || pending.get(id)!==v) return;
    active.add(id);
    let deferred=false;
    try {
      if(isNote(data) && !data.deleted && !data.locked)
        for(const file of data.attachments??[]){
          if(stopped || !valid() || pending.get(id)!==v)return;
          if(!files.get(id)?.includes(file.id)) continue;
          if(quotaBlocked)return;
          try{
            if(file.size>2*1024*1024&&!allowLarge){
              const existing=await remote.metadata(file);
              if(stopped||!valid())return;
              if(!existing&&!allowLarge){
                deferred=true;
                setAttachmentState(file,{phase:"waiting",bytes:0,total:file.size,error:"2 MiB 초과 · 계정 설정에서 대용량 전송을 허용하세요."});
                continue;
              }
            }
            await transfers.ensureUploaded(file);
          }catch(error){
            deferred=true;
            if(syncErrorCode(error)==="resource-exhausted") quotaBlocked=true;
            if(retryableSyncError(error))retryLater();
            if(!stopped&&valid())setAttachmentState(file,{phase:"error",bytes:0,total:file.size,error:syncErrorMessage(error)});
          }
        }
      if(!deferred && !stopped && valid() && pending.get(id)===v){pending.delete(id);files.delete(id);save();}
    } catch { /* transfer state exposes the failure, retain for retry */ }
    finally {
      active.delete(id);
      const requested=rerun.delete(id);
      if(pending.has(id)&&(requested||pending.get(id)!==v)) void resume();
    }
  }
  async function resume(){
    if(stopped || !valid() || !pending.size)return;
    const snapshot=new Map(pending);
    try {
      const rows=await repository.list<{id:string}>("note");
      const notes=new Map(rows.map(row=>[row.id,row.data]));
      for(const [id,v] of snapshot) await send(id,v,notes.get(id));
    } catch { retryLater(); }
  }
  const manual=()=>{quotaBlocked=false;for(const id of active)rerun.add(id);void resume();};
  const large=()=>{allowLarge=true;manual();};
  window.addEventListener("archive:allow-large",large);
  window.addEventListener("online",resume);
  window.addEventListener("archive:retry-files",manual);
  void resume();
  return {
    async prepareNote(item:SyncRecord):Promise<string[]>{
      const deferred:string[]=[];
      if(item.kind!=="note" || item.deleted || !isNote(item.data) || item.data.deleted || item.data.locked) return deferred;
      for(const file of item.data.attachments??[]){
        if(stopped || !valid()) throw Error("계정 연결이 변경되었습니다.");
        if(file.size>2*1024*1024 && !allowLarge){
          deferred.push(file.id);
          continue;
        }
        try{
          await transfers.ensureUploaded(file);
        }catch(error){
          if(syncErrorCode(error)==="resource-exhausted") quotaBlocked=true;
          if(!retryableSyncError(error)||stopped||!valid()||!(await transfers.verifiedLocal(file)))throw error;
          deferred.push(file.id);
          // A crash between the server commit and local acknowledgement must
          // not strand a file. Persist file IDs only, scoped to this user.
          if(stopped||!valid())throw error;
          const previous=files.get(item.id)??[];
          files.set(item.id,[...new Set([...previous,...deferred])]);
          pending.set(item.id,item.version);
          if(!save())throw error;
          setAttachmentState(file,{phase:"waiting",bytes:0,total:file.size,error:"기기 원본 확인 · 첨부 전송 재시도 대기"});
          retryLater();
        }
      }
      return deferred;
    },
    queueDeferred(item:SyncRecord,deferred:string[]){
      if(stopped || !valid() || item.kind!=="note")return;
      if(!deferred.length || item.deleted || !isNote(item.data) || item.data.deleted || item.data.locked || !item.data.attachments?.length){
        pending.delete(item.id);files.delete(item.id);save();return;
      }
      files.set(item.id,deferred);
      pending.set(item.id,item.version);save();
      void send(item.id,item.version,item.data);
    },
    stop() {
      stopped=true;
      clearTimeout(retryTimer);
      window.removeEventListener("online",resume);
      window.removeEventListener("archive:retry-files",manual);
      window.removeEventListener("archive:allow-large",large);
      transfers.stop();
      unregister();
      unregisterServer();
      attachmentSyncChanged(generation);
    },
  };
}
