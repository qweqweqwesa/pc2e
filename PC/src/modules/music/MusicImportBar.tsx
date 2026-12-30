import {useRef,useState} from "react";
import {collectionCommand,refreshCollections,useMusicCollections,type Collections} from "../../core/music-collections";
import {repository} from "../../core/repository";
import {isDesktop} from "../../lib/desktop";
import {SourceFile,type SourceCandidate} from "../../lib/native-source-file";
import type {MusicState} from "../Music";
function enabled(key:string){try{return localStorage.getItem("archive.music."+key)!=="off"}catch{return true}}
export function MusicImportBar({music,collection,change,settings,preferences,disabled}:{
  music:MusicState;collection:string;change?:(id:string)=>void;settings?:()=>void;preferences?:boolean;disabled?:boolean
}){
  const libs=useMusicCollections();
  const files=useRef<HTMLInputElement>(null),folder=useRef<HTMLInputElement>(null);
  const [busy,wait]=useState(false),[message,report]=useState("");
  const [tags,readTags]=useState(()=>enabled("tags"));
  const [covers,readCovers]=useState(()=>enabled("covers"));
  const locked=!!disabled||busy||music.importing||music.libraryBusy||!music.ready;
  const dest=libs.collections.find(c=>c.id===libs.importLibraryId);
  async function link(){
    if(locked)return;
    wait(true);report("");
    const id=collection==="all"?libs.importLibraryId:collection;
    try{
      const epoch=repository.session().epoch;
      const updated=await collectionCommand<Collections|null>("music_collections",{action:"attach",id});
      if(!updated||repository.session().epoch!==epoch)return;
      await refreshCollections();
      const item=updated.folders.find(f=>f.libraryId===id&&!libs.folders.some(old=>old.id===f.id));
      if(!item){report("이미 연결한 폴더는 보관함 설정에서 다시 스캔할 수 있습니다.");return}
      report("하위 폴더에서 새 음악을 찾고 있습니다.");
      const found=await collectionCommand<{files:SourceCandidate[];alreadyImported:number}>("music_external_scan",{folderId:item.id});
      if(repository.session().epoch!==epoch)return;
      report("새 파일 "+found.files.length+"개 · 기존 "+found.alreadyImported+"개");
      if(found.files.length)await music.importFiles(found.files.map(f=>new SourceFile(f,epoch)));
    }catch(e){report(String(e))}finally{wait(false)}
  }
  function add(input:HTMLInputElement){
    const selected=Array.from(input.files??[]).filter(f=>/\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name));
    input.value="";
    if(!selected.length){report("지원하는 음악 파일이 없습니다.");return}
    report("");if(collection!=="all"&&collection!==libs.importLibraryId)change?.(libs.importLibraryId);
    void music.importFiles(selected);
  }
  return <div className="library-import">
    {change&&!preferences&&<select aria-label="표시할 보관함" value={collection} onChange={e=>change(e.target.value)}>
      <option value="all">전체 음악</option>{libs.collections.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>}
    <input hidden type="file" multiple ref={files} accept=".mp3,.m4a,.wav,.ogg,.flac,.aac" onChange={e=>add(e.currentTarget)}/>
    <input hidden type="file" multiple ref={folder} {...{webkitdirectory:""}} onChange={e=>add(e.currentTarget)}/>
    <button disabled={locked} onClick={()=>files.current?.click()}>파일 추가</button>
    <button disabled={locked} onClick={()=>folder.current?.click()}>폴더 가져오기</button>
    {isDesktop&&<button disabled={locked} onClick={()=>void link()}>폴더 연결 · 복사 없음</button>}
    {settings&&<button onClick={settings}>보관함 설정</button>}
    {preferences&&<div className="library-options">
      <p>복사 대상 · {dest?.name??"기본 보관함"}　/　하위 폴더 포함</p>
      <label><input type="checkbox" disabled={locked} checked={tags} onChange={e=>{readTags(e.target.checked);localStorage.setItem("archive.music.tags",e.target.checked?"on":"off")}}/> 곡 정보 읽기</label>
      <label><input type="checkbox" disabled={locked||!tags} checked={tags&&covers} onChange={e=>{readCovers(e.target.checked);localStorage.setItem("archive.music.covers",e.target.checked?"on":"off")}}/> 앨범 표지 읽기</label>
      <p>곡 정보 읽기를 끄면 파일명과 상위 폴더명으로 빠르게 등록하며 가사와 표지를 읽지 않습니다.</p>
    </div>}
    {message&&<small role="status">{message}</small>}
    {!preferences&&music.importing&&<button onClick={music.cancelImport}>중단 · {music.importProgress.done} / {music.importProgress.total}</button>}
    {!preferences&&!music.importing&&(music.importError||music.importMessage)&&<small role="status">{music.importError||music.importMessage}</small>}
  </div>
}
