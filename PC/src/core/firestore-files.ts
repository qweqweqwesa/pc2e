import type { Auth } from "firebase/auth";
import { collection, doc, getDocFromServer, getFirestore, runTransaction } from "firebase/firestore";
import { blobSha256, isNoteAttachment, type NoteAttachment } from "../lib/note-attachment.ts";
import type { AttachmentManifest } from "./attachment-transfers";

export const FILE_CHUNK_BYTES=196608;
export interface FileDocuments {
  get(id:string):Promise<Record<string,unknown>|null>;
  put(id:string,value:Record<string,unknown>):Promise<void>;
}
export function firestoreFileTransport(uid:string,documents:FileDocuments,valid:()=>boolean) {
  const guard=()=>{if(!valid()) throw Error("첨부 파일 계정이 변경되었습니다.");};
  const check=(file:NoteAttachment)=>{guard();if(!isNoteAttachment(file)||file.owner!==`account:${uid}`)throw Error("현재 계정의 첨부 파일이 아닙니다.");};
  const base=(file:NoteAttachment)=>`${file.id}_manifest`;
  async function metadata(file:NoteAttachment):Promise<AttachmentManifest|null> {
    check(file);const value=await documents.get(base(file));guard();if(!value)return null;
    if(value.schemaVersion!==1||value.kind!=="manifest"||value.fileId!==file.id||value.owner!==file.owner||value.fileName!==file.fileName||value.size!==file.size||typeof value.sha256!=="string"||!/^[a-f0-9]{64}$/.test(value.sha256)||value.chunkCount!==Math.ceil(file.size/FILE_CHUNK_BYTES))throw Error("첨부 파일 명세가 원본과 다릅니다.");
    if(file.sha256 && file.sha256!==value.sha256)throw Error("첨부 원본 해시가 다릅니다.");
    return {size:file.size,fileName:file.fileName,owner:file.owner,sha256:value.sha256};
  }
  return {
    metadata,
    async upload(file:NoteAttachment,blob:Blob,hash:string,signal:AbortSignal,progress:(bytes:number)=>void) {
      check(file);if(blob.size!==file.size||await blobSha256(blob)!==hash||(file.sha256&&file.sha256!==hash))throw Error("첨부 원본 내용이 다릅니다.");
      const count=Math.ceil(blob.size/FILE_CHUNK_BYTES);
      for(let index=0;index<count;index++) {
        guard();signal.throwIfAborted();
        const bytes=new Uint8Array(await blob.slice(index*FILE_CHUNK_BYTES,(index+1)*FILE_CHUNK_BYTES).arrayBuffer());
        let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        guard();signal.throwIfAborted();
        await documents.put(`${file.id}_part_${String(index).padStart(4,"0")}`,{schemaVersion:1,kind:"chunk",fileId:file.id,index,sha256:hash,data:btoa(binary)});
        guard();signal.throwIfAborted();progress(Math.min(blob.size,(index+1)*FILE_CHUNK_BYTES));
      }
      guard();signal.throwIfAborted();
      await documents.put(base(file),{schemaVersion:1,kind:"manifest",fileId:file.id,owner:file.owner,fileName:file.fileName,size:file.size,sha256:hash,chunkCount:count});
      guard();signal.throwIfAborted();
    },
    async download(file:NoteAttachment,signal:AbortSignal) {
      const header=await metadata(file);if(!header)throw Error("첨부 파일이 아직 업로드되지 않았습니다.");
      const parts:Uint8Array<ArrayBuffer>[]=[];
      for(let index=0;index<Math.ceil(file.size/FILE_CHUNK_BYTES);index++) {
        guard();signal.throwIfAborted();
        const part=await documents.get(`${file.id}_part_${String(index).padStart(4,"0")}`);guard();signal.throwIfAborted();
        if(!part||part.schemaVersion!==1||part.kind!=="chunk"||part.fileId!==file.id||part.index!==index||part.sha256!==header.sha256||typeof part.data!=="string"||part.data.length>262144||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(part.data))throw Error("첨부 조각을 확인하지 못했습니다.");
        const bytes=Uint8Array.from(atob(part.data),c=>c.charCodeAt(0));
        if(bytes.length!==Math.min(FILE_CHUNK_BYTES,file.size-index*FILE_CHUNK_BYTES))throw Error("첨부 조각 크기가 다릅니다.");
        parts.push(bytes);
      }
      const blob=new Blob(parts,{type:file.mime});
      if(blob.size!==file.size||await blobSha256(blob)!==header.sha256)throw Error("첨부 파일 무결성 확인에 실패했습니다.");
      guard();signal.throwIfAborted();return blob;
    },
  };
}
export function createFirestoreFiles(auth:Auth,valid:()=>boolean) {
  const uid=auth.currentUser?.uid;if(!uid)throw Error("로그인이 필요합니다.");
  const db=getFirestore(auth.app),path=collection(db,`users/${uid}/desktopV2Files`);
  const guard=()=>{if(!valid()||auth.currentUser?.uid!==uid)throw Error("첨부 파일 계정이 변경되었습니다.");};
  return firestoreFileTransport(uid,{
    async get(id){guard();const result=await getDocFromServer(doc(path,id));guard();return result.exists()?result.data():null;},
    async put(id,value){guard();await runTransaction(db,async tx=>{
      guard();const ref=doc(path,id),old=await tx.get(ref);guard();
      if(old.exists()) {
        const data=old.data();if(Object.keys(data).length!==Object.keys(value).length||Object.entries(value).some(([key,v])=>data[key]!==v))throw Error("같은 첨부 ID의 내용이 다릅니다.");
      } else tx.set(ref,value);
    });guard();},
  },()=>valid()&&auth.currentUser?.uid===uid);
}
