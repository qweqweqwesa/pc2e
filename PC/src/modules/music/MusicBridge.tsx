import {useState} from "react";
import type {MusicState} from "../Music";
import {invoke} from "@tauri-apps/api/core";
export function MusicBridge({music:m}:{music:MusicState}){
  const [message,show]=useState("");
  const [busy,set]=useState(false);

  async function perform(mode:"send"|"play"|"save"){
    set(true);
    try{
      const library=m.tracks.filter(t=>!t.removedAt&&t.contentHash);
      if(mode==="send"){
        const ids=new Map(library.map(t=>[t.id,t.contentHash!.toLowerCase()]));
        const all=m.queue.slice(m.index,m.index+500).map(e=>ids.get(e.trackId));
        if(!all[0])throw Error("현재 곡의 파일 지문이 없습니다. 원본을 음악 보관함에 가져오세요.");
        const hashes=all.filter(Boolean);
        await invoke("lan_state",{queue:{hashes,seconds:m.capturePlayback().position}});
        show(hashes.length+"곡과 현재 위치를 기기 연결 세션에 공유했습니다.");return;
      }
      const {queue:data}=await invoke<{queue:{hashes:string[];seconds:number}|null}>("lan_state",{queue:null});
      if(!data||!Array.isArray(data.hashes)||!data.hashes.length||data.hashes.length>500||
        !data.hashes.every((x:unknown)=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x))||
        !Number.isFinite(data.seconds)||data.seconds<0||data.seconds>604800)throw Error("받을 대기열이 없습니다.");
      const lookup=new Map(library.map(t=>[t.contentHash!.toLowerCase(),t]));
      const mapped=(data.hashes as string[]).map(x=>lookup.get(x));
      const found=mapped.filter((x):x is NonNullable<typeof x>=>!!x);
      if(!found.length)throw Error("일치하는 음악 파일이 없습니다.");
      if(mode==="play")m.playTracks(found,0,false,mapped[0]?data.seconds:0);
      else if(!await m.savePlaylist({id:crypto.randomUUID(),name:"이어 듣기 "+new Date().toLocaleDateString(),updatedAt:new Date().toISOString(),trackIds:[...new Set(found.map(t=>t.id))]}))throw Error("목록 저장 실패");
      show(found.length+"곡 연결 · 미보유 "+(mapped.length-found.length)+"곡");
    }catch(e){show(String(e))}finally{set(false)}
  }
  return <details><summary>다른 기기에서 이어 듣기</summary>
    <p>두 기기에 같은 음원이 있어야 합니다. 현재 곡부터 최대 500곡의 파일 지문과 재생 위치를 Wi-Fi 연결 중에만 공유합니다.</p>
    {(["send","play","save"] as const).map((key,i)=><button key={key} disabled={busy||!m.ready} onClick={()=>void perform(key)}>{["보내기","받고 재생","목록으로 저장"][i]}</button>)}
    <p role="status">{message}</p></details>
}
