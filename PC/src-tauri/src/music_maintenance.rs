//! Single, cancellable read-only music scan. DB records use captured revisions.
use serde::Serialize;
use serde_json::{json,Value};
use std::{collections::HashSet,io::Read,path::Path,process::{Command,Stdio},sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}},time::{Duration,Instant}};
use tauri::{Emitter,Manager};
#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Status {id:String,mode:String,running:bool,done:usize,total:usize,saved:usize,failed:usize,current:String,cancelled:bool,errors:Vec<String>}
struct Job {session:String,cancel:Arc<AtomicBool>,status:Arc<Mutex<Status>>}
#[derive(Default)] pub struct MaintenanceState(Mutex<Option<Job>>);
fn check(window:&tauri::Window,session:&str)->Result<(),String> {
    if window.label()!="main" {return Err("음악 관리는 기본 창에서 진행하세요.".into());}
    window.state::<crate::core::CoreState>().check_music_session(session)
}
#[tauri::command]
pub fn music_maintenance_status(window:tauri::Window,session:String,cancel:bool)->Result<Value,String> {
    check(&window,&session)?;
    let state=window.state::<MaintenanceState>();let guard=state.0.lock().map_err(|e|e.to_string())?;
    let Some(job)=guard.as_ref() else {return Ok(Value::Null)};
    if job.session!=session {return Ok(Value::Null)}
    if cancel {job.cancel.store(true,Ordering::SeqCst);}
    let snapshot=job.status.lock().map_err(|e|e.to_string())?.clone();
    serde_json::to_value(snapshot).map_err(|e|e.to_string())
}
fn scan(app:&tauri::AppHandle,session:&str,engine:&Path,path:&Path,cancel:&AtomicBool)->Result<Value,String> {
    let mut command=Command::new(engine);
    command.current_dir(engine.parent().ok_or("엔진 경로 오류")?)
        .args(["-hide_banner","-nostdin","-nostats","-loglevel","info","-threads","1","-protocol_whitelist","file,pipe","-i"])
        .arg(path).args(["-map","0:a:0","-vn","-sn","-dn","-filter_threads","1","-af","replaygain","-f","null","-"])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
    let mut child=command.spawn().map_err(|e|format!("ReplayGain 엔진 실행 실패: {e}"))?;
    let mut reader=child.stderr.take().ok_or("분석 출력 오류")?;
    let output=std::thread::spawn(move||{
        let mut tail=Vec::new();let mut bytes=[0u8;8192];
        while let Ok(n)=reader.read(&mut bytes) {if n==0 {break}tail.extend_from_slice(&bytes[..n]);if tail.len()>65536 {tail.drain(..tail.len()-65536);}}
        String::from_utf8_lossy(&tail).into_owned()
    });
    let start=Instant::now();
    let result=loop {
        if cancel.load(Ordering::SeqCst) || start.elapsed()>Duration::from_secs(4*3600) || app.state::<crate::core::CoreState>().check_music_session(session).is_err() {
            let _=child.kill();let _=child.wait();break Err("분석 취소·세션 변경·제한 시간 초과".to_string());
        }
        match child.try_wait() {Ok(Some(status))=>break Ok(status),Ok(None)=>std::thread::sleep(Duration::from_millis(100)),Err(e)=>{let _=child.kill();let _=child.wait();break Err(e.to_string());}}
    };
    let log=output.join().map_err(|_|"분석 출력 읽기 실패")?;
    if !result?.success() {return Err(format!("ReplayGain 분석 실패: {}",log.chars().rev().take(1500).collect::<String>().chars().rev().collect::<String>()));}
    archive_audio::maintenance::replaygain_result(&log)
}
#[tauri::command]
pub async fn music_maintenance_start(window:tauri::Window,session:String,mode:String,ids:Option<Vec<String>>)->Result<Value,String> {
    check(&window,&session)?;let app=window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{
        if mode!="refresh" && mode!="replaygain" {return Err("지원하지 않는 음악 작업입니다.".into());}
        let engine=if mode=="replaygain" {Some(crate::bundled_media::file(&app,"ffmpeg/ffmpeg.exe")?)} else {None};
        let selected=ids.map(|items|items.into_iter().collect::<HashSet<_>>());
        let records=app.state::<crate::core::CoreState>().music_records(&session)?.into_iter()
            .filter(|r|r.data["removedAt"].is_null() && selected.as_ref().map_or(true,|ids|ids.contains(&r.id))).collect::<Vec<_>>();
        if records.is_empty() {return Err("처리할 곡이 없습니다.".into());}
        let status=Arc::new(Mutex::new(Status{id:uuid::Uuid::new_v4().to_string(),mode:mode.clone(),running:true,done:0,total:records.len(),saved:0,failed:0,current:String::new(),cancelled:false,errors:vec![]}));
        let cancel=Arc::new(AtomicBool::new(false));
        let initial=serde_json::to_value(status.lock().map_err(|e|e.to_string())?.clone()).map_err(|e|e.to_string())?;
        {let state=app.state::<MaintenanceState>();let mut guard=state.0.lock().map_err(|e|e.to_string())?;
            if guard.as_ref().is_some_and(|job|job.status.lock().map(|s|s.running).unwrap_or(true)) {return Err("진행 중인 음악 작업을 끝내거나 취소하세요.".into());}
            app.state::<crate::core::CoreState>().check_music_session(&session)?;
            *guard=Some(Job{session:session.clone(),cancel:cancel.clone(),status:status.clone()});
        }
        std::thread::spawn(move||{
            for record in records {
                if cancel.load(Ordering::SeqCst) || app.state::<crate::core::CoreState>().check_music_session(&session).is_err() {cancel.store(true,Ordering::SeqCst);break;}
                let name=record.data["name"].as_str().unwrap_or("음악").to_string();
                if let Ok(mut s)=status.lock() {s.current=name.clone();}
                let result=(||->Result<(),String>{
                    let core=app.state::<crate::core::CoreState>();
                    if core.music_record(&session,&record.id)?.revision!=record.revision {return Err("작업 대기 중 곡 정보가 변경되었습니다. 최신 내용을 보존합니다.".into());}
                    let source=crate::music_offline::path(&app,&record.data).or_else(|_|crate::music::managed_path(&app,&session,&record.id))?;
                    let before=archive_audio::fingerprint(&source)?;
                    let mut data=if let Some(engine)=&engine {
                        let calculated=scan(&app,&session,engine,&source,&cancel)?;
                        let mut data=record.data.clone();
                        if !data["replayGain"].is_object() {data["replayGain"]=json!({});}
                        for (key,value) in calculated.as_object().ok_or("분석 결과 오류")? {data["replayGain"][key.as_str()]=value.clone();}
                        data["replayGainAnalysis"]=json!({"method":"ffmpeg-replaygain","fileHash":before});data
                    } else {archive_audio::maintenance::refresh(&source,&record.data,&before)?};
                    if cancel.load(Ordering::SeqCst) {return Err("작업을 취소했습니다.".into());}
                    if archive_audio::fingerprint(&source)?!=before {return Err("작업 중 파일이 변경되었습니다. 기존 정보를 유지합니다.".into());}
                    core.check_music_session(&session)?;
                    data.as_object_mut().ok_or("곡 정보 오류")?.remove("cachedArtwork");
                    crate::music_collections::cache_art(&app,&mut data)?;
                    core.replace_music_record(&session,data,record.revision)?;
                    Ok(())
                })();
                if let Ok(mut s)=status.lock() {s.done+=1;match result {Ok(())=>s.saved+=1,Err(e)=>{if !cancel.load(Ordering::SeqCst) {s.failed+=1;if s.errors.len()<20 {s.errors.push(format!("{name}: {e}"));}}}}}
            }
            if let Ok(mut s)=status.lock() {s.running=false;s.current.clear();s.cancelled=cancel.load(Ordering::SeqCst);}
            let _=app.emit("core:changed","track");
        });
        Ok(initial)
    }).await.map_err(|e|e.to_string())?
}
pub fn closing(app:&tauri::AppHandle)->bool {
    let Some(state)=app.try_state::<MaintenanceState>() else {return false};
    if let Ok(guard)=state.0.lock() {if let Some(job)=guard.as_ref() {if job.status.lock().map(|s|s.running).unwrap_or(true) {job.cancel.store(true,Ordering::SeqCst);let _=app.emit("audio:conversion-closing","음악 작업을 취소하고 있습니다. 잠시 후 다시 닫으세요.");return true;}}}
    false
}
