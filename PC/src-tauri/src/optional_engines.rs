//! Optional, pinned Windows engines. Downloads never receive a URL/path from IPC.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}, process::{Command, Stdio}, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}, time::Duration};
use tauri::{Emitter, Manager};
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all="camelCase")]
struct Payload { path:String, size:u64, sha256:String }
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all="camelCase")]
struct Package { id:String, title:String, version:String, url:String, sha256:String, download_bytes:u64, max_bytes:u64, files:Vec<Payload> }
#[derive(Default)]
pub struct EngineState(Mutex<Option<Arc<AtomicBool>>>);
fn catalog()->Result<Vec<Package>,String> { serde_json::from_str(include_str!("../resources/optional-engines.json")).map_err(|e|e.to_string()) }
fn package(id:&str)->Result<Package,String> { catalog()?.into_iter().find(|p|p.id==id).ok_or("알 수 없는 엔진입니다.".into()) }
fn root(app:&tauri::AppHandle,p:&Package)->Result<PathBuf,String> { Ok(app.path().app_local_data_dir().map_err(|e|e.to_string())?.join("optional-engines").join(format!("{}-{}",p.id,p.version))) }
fn owner(w:&tauri::Window,session:&str)->Result<String,String> {
    if w.label()!="main" {return Err("기본 창의 설정에서만 다운로드할 수 있습니다.".into())}
    w.state::<crate::core::CoreState>().media_owner(session)
}
fn check(w:&tauri::Window,session:&str,expected:&str,cancel:&AtomicBool)->Result<(),String> {
    if cancel.load(Ordering::Relaxed) {return Err("다운로드를 취소했습니다.".into())}
    if owner(w,session)?!=expected {return Err("계정이 변경되어 다운로드를 중단했습니다.".into())} Ok(())
}
fn sha(path:&Path)->Result<String,String> {
    let mut f=fs::File::open(path).map_err(|e|e.to_string())?;let mut h=Sha256::new();let mut b=[0u8;65536];
    loop {let n=f.read(&mut b).map_err(|e|e.to_string())?;if n==0 {break} h.update(&b[..n]);} Ok(format!("{:x}",h.finalize()))
}
fn present(dir:&Path,p:&Package)->bool { p.files.iter().all(|f|fs::symlink_metadata(dir.join(&f.path)).map(|m|m.is_file()&&!m.file_type().is_symlink()&&m.len()==f.size).unwrap_or(false)) }
fn verify(dir:&Path,p:&Package)->Result<(),String> {
    if !present(dir,p) {return Err("엔진 파일이 없거나 손상됐습니다. 설정 → 추가 기능 다운로드를 확인하세요.".into())}
    for f in &p.files {if sha(&dir.join(&f.path))?!=f.sha256 {return Err("엔진 무결성 검사 실패. 설치 폴더를 확인하세요.".into())}} Ok(())
}
/// Native callers verify every payload before loading a DLL or spawning a process.
pub fn file(app:&tauri::AppHandle,id:&str,relative:&str)->Result<PathBuf,String> {
    let p=package(id)?;if !p.files.iter().any(|f|f.path==relative) {return Err("승인되지 않은 엔진 파일입니다.".into())}
    let dir=root(app,&p)?;verify(&dir,&p)?;Ok(dir.join(relative))
}
#[tauri::command]
pub fn engine_download_status(window:tauri::Window,session:String)->Result<serde_json::Value,String> {
    owner(&window,&session)?;let app=window.app_handle();
    let rows:Vec<_>=catalog()?.into_iter().map(|p| {let installed=root(app,&p).map(|d|present(&d,&p)).unwrap_or(false);serde_json::json!({"id":p.id,"title":p.title,"url":p.url,"downloadBytes":p.download_bytes,"installedBytes":p.files.iter().map(|f|f.size).sum::<u64>(),"installed":installed})}).collect();
    Ok(serde_json::json!({"supported":cfg!(target_os="windows"),"packages":rows}))
}
#[tauri::command]
pub fn engine_download_cancel(window:tauri::Window,session:String)->Result<(),String> {
    owner(&window,&session)?;
    if let Some(c)=window.state::<EngineState>().0.lock().map_err(|_|"다운로드 잠금 오류")?.as_ref() {c.store(true,Ordering::Relaxed)} Ok(())
}
fn progress(w:&tauri::Window,id:&str,stage:&str,done:u64,total:u64) {let _=w.emit("engine-download-progress",serde_json::json!({"id":id,"stage":stage,"done":done,"total":total}));}
fn tar()->Result<PathBuf,String> {
    // Fixed trusted OS tool, never PATH or a downloaded extractor. Windows 11 bsdtar supports ZIP/7z.
    let win=std::env::var_os("SystemRoot").ok_or("Windows 11에서만 자동 설치할 수 있습니다.")?;
    let path=PathBuf::from(win).join("System32/tar.exe");if !path.is_file() {return Err("Windows tar.exe가 없습니다. Windows 복구 후 다시 시도하세요.".into())} Ok(path)
}
fn safe_entry(s:&str)->bool { !s.is_empty()&&!s.starts_with('/')&&!s.starts_with('-')&&!s.contains(|c|matches!(c,'\\'|':'|'\r'|'\0'))&&s.split('/').all(|v|v!="..") }
fn install(w:&tauri::Window,session:&str,expected:&str,p:&Package,cancel:&AtomicBool)->Result<(),String> {
    if !cfg!(target_os="windows") {return Err("자동 다운로드 설치는 Windows 11에서 지원합니다.".into())}
    check(w,session,expected,cancel)?;let dest=root(w.app_handle(),p)?;
    if dest.exists() {verify(&dest,p)?;return Ok(())}
    let parent=dest.parent().ok_or("엔진 경로 오류")?;fs::create_dir_all(parent).map_err(|e|e.to_string())?;
    let stage=tempfile::Builder::new().prefix(".download-").tempdir_in(parent).map_err(|e|e.to_string())?;
    let archive=stage.path().join("payload.archive");
    let client=reqwest::blocking::Client::builder().connect_timeout(Duration::from_secs(20)).timeout(Duration::from_secs(900))
        .redirect(reqwest::redirect::Policy::custom(|a| {let host=a.url().host_str().unwrap_or("");if a.previous().len()>5||a.url().scheme()!="https"||!matches!(host,"github.com"|"release-assets.githubusercontent.com"|"objects.githubusercontent.com") {a.stop()} else {a.follow()}}))
        .build().map_err(|e|e.to_string())?;
    let mut response=client.get(&p.url).header("User-Agent","Archive-Optional-Engines").send().and_then(|r|r.error_for_status()).map_err(|_|"공식 다운로드에 연결하지 못했습니다. 연결 또는 배포 링크를 확인하세요.")?;
    if response.content_length().unwrap_or(0)>p.max_bytes {return Err("다운로드 크기 제한을 넘었습니다.".into())}
    let mut out=fs::File::create(&archive).map_err(|e|e.to_string())?;let mut total=0u64;let mut h=Sha256::new();let mut buf=[0u8;65536];
    loop { check(w,session,expected,cancel)?;let n=response.read(&mut buf).map_err(|_|"다운로드가 중단됐습니다. 다시 시도하세요.")?;if n==0 {break} total+=n as u64;
        if total>p.max_bytes {return Err("다운로드 크기 제한을 넘었습니다.".into())} out.write_all(&buf[..n]).map_err(|e|e.to_string())?;h.update(&buf[..n]);progress(w,&p.id,"다운로드",total,p.download_bytes);
    }
    out.sync_all().map_err(|e|e.to_string())?;drop(out);
    if format!("{:x}",h.finalize())!=p.sha256 {return Err("배포 파일의 SHA-256이 달라 설치하지 않았습니다. 앱의 다운로드 목록 업데이트가 필요합니다.".into())}
    check(w,session,expected,cancel)?;progress(w,&p.id,"검증·설치",0,0);
    let extractor=tar()?;
    let mut list=Command::new(&extractor).arg("-tf").arg(&archive).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e|e.to_string())?;
    let mut listing=String::new();let read=list.stdout.take().ok_or("압축 목록 오류")?.take(1024*1024+1).read_to_string(&mut listing);
    if read.is_err()||listing.len()>1024*1024 {let _=list.kill();let _=list.wait();return Err("압축 목록 제한 오류".into())}
    if !list.wait().map_err(|e|e.to_string())?.success() {return Err("압축 목록을 읽지 못했습니다.".into())}
    let entries:Vec<&str>=listing.lines().collect();if entries.iter().any(|s|!safe_entry(s)) {return Err("안전하지 않은 압축 경로입니다.".into())}
    let payload=stage.path().join("installed");fs::create_dir(&payload).map_err(|e|e.to_string())?;
    for f in &p.files {
        check(w,session,expected,cancel)?;
        let name=f.path.rsplit('/').next().ok_or("엔진 파일명 오류")?;
        let matches:Vec<_>=entries.iter().filter(|entry|entry.rsplit('/').next()==Some(name)).collect();
        if matches.len()!=1 {return Err(format!("압축 파일에 필요한 파일이 없거나 중복됐습니다: {name}"))}
        let target=payload.join(&f.path);fs::create_dir_all(target.parent().ok_or("엔진 경로 오류")?).map_err(|e|e.to_string())?;
        // Extract stdout into our fixed path. Archive paths, permissions, links never touch the filesystem.
        let mut child=Command::new(&extractor).arg("-xOf").arg(&archive).arg("--").arg(matches[0]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e|e.to_string())?;
        let result=(||->Result<(),String>{
            let mut input=child.stdout.take().ok_or("압축 스트림 오류")?;let mut output=fs::OpenOptions::new().create_new(true).write(true).open(&target).map_err(|e|e.to_string())?;let mut size=0u64;
            loop {check(w,session,expected,cancel)?;let n=input.read(&mut buf).map_err(|e|e.to_string())?;if n==0 {break} size+=n as u64;if size>f.size {return Err("압축 해제 크기 제한 오류".into())} output.write_all(&buf[..n]).map_err(|e|e.to_string())?;}
            if size!=f.size {return Err("엔진 파일 크기 오류".into())} output.sync_all().map_err(|e|e.to_string())?;Ok(())
        })();
        if result.is_err() {let _=child.kill();} let status=child.wait().map_err(|e|e.to_string())?;result?;if !status.success(){return Err("압축 해제에 실패했습니다.".into())}
    }
    verify(&payload,p)?;check(w,session,expected,cancel)?;
    fs::rename(&payload,&dest).map_err(|e|e.to_string())?;progress(w,&p.id,"설치 완료",1,1);Ok(())
}
#[tauri::command]
pub async fn engine_download_install(window:tauri::Window,session:String,id:String)->Result<(),String> {
    let expected=owner(&window,&session)?;let p=package(&id)?;let cancel=Arc::new(AtomicBool::new(false));
    {let state=window.state::<EngineState>();let mut lock=state.0.lock().map_err(|_|"다운로드 잠금 오류")?;if lock.is_some(){return Err("다른 엔진을 다운로드 중입니다.".into())}*lock=Some(cancel.clone());}
    let app=window.app_handle().clone();
    let result=tauri::async_runtime::spawn_blocking(move||install(&window,&session,&expected,&p,&cancel)).await.map_err(|e|e.to_string()).and_then(|v|v);
    *app.state::<EngineState>().0.lock().map_err(|_|"다운로드 잠금 오류")?=None;result
}
#[cfg(test)]
mod tests {use super::*;#[test]fn catalog_is_fixed_and_safe(){let c=catalog().unwrap();assert_eq!(c.len(),3);for p in c {assert!(p.url.starts_with("https://github.com/"));assert_eq!(p.sha256.len(),64);for f in p.files {assert!(safe_entry(&f.path));assert_eq!(f.sha256.len(),64);}}}#[test]fn refuses_archive_paths(){for s in ["../evil","/evil","C:/evil","a/../evil","-evil","a\\evil"] {assert!(!safe_entry(s));}}}
