import {useEffect,useRef,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {isDesktop} from "../lib/desktop";
import {flushData,getDataStatus} from "./data-store";
import {repository} from "./repository";
import {useSyncState,startSync,stopSync,awaitCloudSends} from "./cloud-sync";
import type {MusicState} from "../modules/Music";

const defaults={auto:false,hotkeys:false,mediaKeys:false,games:"",except:"",tray:false,reduce:false};
export type PowerPrefs=typeof defaults;
export function readPower():PowerPrefs{
  try{
    const raw=JSON.parse(localStorage.getItem("archive.power")||"{}");
    return {...defaults,...Object.fromEntries(Object.entries(defaults)
      .filter(([key,sample])=>typeof raw?.[key]===typeof sample)
      .map(([key])=>[key,raw[key]]))};
  }catch{return defaults}
}
type Snapshot={index:number;position:number;volume:number;playing:boolean;error:string};
type Lease={game:boolean;sync:boolean;epoch:string;entries:string[];volume:number};
const names=(s:string)=>s.split(",").map(x=>x.trim()).filter(Boolean);
export function usePower(music:MusicState,off:boolean,blocked:boolean,notice:(m:string)=>void){
  const sync=useSyncState();
  const [prefs,setPrefs]=useState(readPower);
  const [sleeping,setSleeping]=useState(false);
  const lease=useRef<Lease|null>(null);
  const startup=useRef(false);
  const current=useRef({music,blocked,notice,sync,prefs});
  current.current={music,blocked,notice,sync,prefs};
  const dispatch=useRef<(key:string)=>void>(()=>{});
  useEffect(()=>{
    document.documentElement.classList.toggle("archive-reduce",prefs.reduce);
    if(off||!isDesktop)return;
    void invoke("power_config",{auto:prefs.auto,hotkeys:prefs.hotkeys,mediaKeys:prefs.mediaKeys,games:names(prefs.games),except:names(prefs.except)}).catch(e=>notice(String(e)));
  },[prefs,off]);
  useEffect(()=>{
    if(off||!isDesktop)return;
    let disposed=false,quitting=false;
    const w=getCurrentWindow();
    const disposers:Array<()=>void>=[];
    const own=(stop:()=>void)=>{if(disposed)stop();else disposers.push(stop)};
    async function leave(quit=false){
      const previous=lease.current;
      if(!previous)return;
      const snap=await invoke<Snapshot|null>("power_leave");
      lease.current=null;
      setSleeping(false);
      document.documentElement.classList.remove("archive-asleep");
      const {music:m,notice:warn}=current.current;
      if(snap && previous.epoch===repository.session().epoch){
        const index=m.queue.findIndex(x=>x.id===previous.entries[snap.index]);
        if(index>=0){
          if(snap.volume!==previous.volume)m.setVolume(snap.volume);
          m.restorePlayback(index,snap.position,!quit&&snap.playing);
        }
        if(snap.error)warn(snap.error);
      }

      if(!quit && previous.sync && previous.epoch===repository.session().epoch)
        void startSync().catch(e=>warn(String(e)));
    }
    async function handle(key:string){
      if(disposed)return;
      const {music:m,blocked:busy,sync:s}=current.current;
      if(key==="game-end"){if(lease.current?.game)await leave();return}
      if(key==="show"||key==="error"){await leave();return}
      if(key==="quit"){
        await leave(true);await new Promise(resolve=>setTimeout(resolve,80));current.current.music.pause();await flushData();
        if(getDataStatus().error)throw Error(getDataStatus().error);
        quitting=true;try{await w.close()}finally{setTimeout(()=>{quitting=false},1000)}
        return;
      }
      if(lease.current)return;
      if(key==="toggle"){m.toggle();return}
      if(key==="next"||key==="prev"){m.step(key==="next"?1:-1);return}
      if(key==="up"||key==="down"){m.adjustVolume(key==="up"?0.05:-0.05);return}
      if(key!=="sleep"&&key!=="game")return;
      if(busy||getDataStatus().pending>0&&key==="game"||m.libraryBusy||m.saveError||getDataStatus().error||document.querySelector("dialog[open]")){
        if(key==="sleep")throw Error("다른 창이나 작업을 마치고 저장 상태를 확인하세요.");
        return;
      }
      const initialEpoch=repository.session().epoch;
      await flushData();
      if(disposed||initialEpoch!==repository.session().epoch||current.current.blocked||!getDataStatus().ready)return;
      const live=current.current.music;
      const captured=live.capturePlayback();
      if(captured.playing && (!live.current||live.audioSettings.outputDevice)){
        throw Error("절전 재생은 로컬 음원과 기본 출력 장치를 사용합니다.");
      }
      const epoch=repository.session().epoch;
      const volume=live.muted?0:live.volume;
      const queue=captured.playing?{session:epoch,ids:live.queue.map(x=>x.trackId),
        index:live.index,position:captured.position,volume,repeat:live.repeat,
        deadline:live.sleepDeadline,afterTrack:live.sleepAfterTrack}:null;
      if(captured.playing)live.pause();
      try{
        await flushData();
        if(disposed||epoch!==repository.session().epoch||getDataStatus().error)throw Error("저장 상태가 변경되었습니다.");
        await invoke("power_enter",{queue});
        if(disposed||epoch!==repository.session().epoch){
          await invoke("power_leave");
          return;
        }
        lease.current={game:key==="game",sync:s.running,epoch,entries:live.queue.map(x=>x.id),volume};
        if(s.running){stopSync();void awaitCloudSends()}
        setSleeping(true);
        document.documentElement.classList.add("archive-asleep");
        void invoke("power_park",{game:key==="game"}).catch(()=>{ /* hidden mode remains available */ });
      }catch(e){
        if(captured.playing&&!disposed&&epoch===repository.session().epoch)
          live.restorePlayback(live.index,captured.position,true);
        throw e;
      }
    }
    let serial=Promise.resolve();
    const send=(key:string)=>{serial=serial.then(()=>handle(key)).catch(e=>current.current.notice(String(e)))};
    dispatch.current=send;
    const failed=(error:unknown)=>{if(!disposed)current.current.notice(String(error))};
    void listen<string>("power-key",e=>send(e.payload)).then(own).catch(failed);
    void listen<string>("power-return",e=>send(e.payload)).then(own).catch(failed);
    void w.onCloseRequested(e=>{
      if(!quitting&&current.current.prefs.tray){e.preventDefault();send("sleep")}
    }).then(own).catch(failed);
    const focus=()=>{if(lease.current)send("show")};
    window.addEventListener("focus",focus);
    return ()=>{disposed=true;window.removeEventListener("focus",focus);disposers.forEach(fn=>fn())};
  },[off]);
  useEffect(()=>{
    if(off||!isDesktop||blocked||!music.ready||startup.current)return;
    const timer=setTimeout(()=>{
      startup.current=true;
      void invoke<boolean>("startup_tray").then(enabled=>{if(enabled)dispatch.current("sleep")}).catch(()=>{});
    },1200);
    return ()=>clearTimeout(timer);
  },[off,blocked,music.ready]);
  return {prefs,sleeping,save:(next:PowerPrefs)=>{
    localStorage.setItem("archive.power",JSON.stringify(next));setPrefs(next);
  },send:(key:string)=>dispatch.current(key)};
}
