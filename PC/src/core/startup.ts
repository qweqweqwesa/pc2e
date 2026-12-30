import {invoke} from "@tauri-apps/api/core";
import {isDesktop} from "../lib/desktop";
import {seedNotes,getNotes} from "../lib/store";
import {initializeData,flushData,getDataStatus} from "./data-store";
import {initializeNoteFileBroker} from "./note-file-broker";
import {updateAccount} from "./account-state";

// Storage and draft recovery must finish before editors can submit writes.
// Account restoration can take longer and has its own recovery controls.
let startup:Promise<void>|undefined;
export function startCore(stage:(label:string)=>void):Promise<void> {
  return startup ??= (async()=>{
    if(isDesktop){
      stage("저장소 연결");
      const boot=await invoke<{error:string}>("core_boot_status");
      if(boot.error)throw new Error(boot.error);
    }
    stage("기록과 미저장 초안 읽기");
    await initializeData();
    if(!isDesktop){
      seedNotes();
      if(!getDataStatus().error)await flushData();
      return;
    }
    stage("첨부 파일 연결");
    await initializeNoteFileBroker(getNotes);
    stage("계정 확인");
    void import("./firebase-account")
      .then(m=>m.initializeTokenRefresh())
      .catch(error=>updateAccount({
        loading:false,error:"계정을 확인하지 못했습니다. "+String(error),
      }));
  })();
}
