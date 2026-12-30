use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Seek, SeekFrom},
    path::PathBuf,
    sync::Mutex,
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
#[derive(Clone, Serialize, Deserialize)]
struct Source {
    id: String,
    path: PathBuf,
}
#[derive(Clone)]
struct Entry {
    path: PathBuf,
    size: u64,
    modified: u128,
    session: String,
}
#[derive(Default)]
pub struct SourceState(Mutex<HashMap<String, Entry>>);
fn config(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("music-sources.json"))
}
fn read(app: &tauri::AppHandle) -> Result<Vec<Source>, String> {
    let p = config(app)?;
    if !p.exists() {
        return Ok(vec![]);
    }
    if fs::metadata(&p).map_err(|e| e.to_string())?.len() > 1024 * 1024 {
        return Err("원본 폴더 설정 크기 초과".into());
    }
    serde_json::from_slice(&fs::read(p).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
fn modified(m: &fs::Metadata) -> u128 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|t| t.as_nanos())
        .unwrap_or(0)
}
fn link(m: &fs::Metadata) -> bool {
    if m.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    false
}
#[tauri::command]
pub async fn music_sources(
    window: tauri::Window,
    session: String,
    action: String,
    source_id: Option<String>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("기본 창에서 관리하세요.".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{
 app.state::<crate::core::CoreState>().check_music_session(&session)?;let mut sources=read(&app)?;
 match action.as_str(){"choose"=>{let Some(f)=app.dialog().file().set_title("음악 원본 폴더 등록").blocking_pick_folder()else{return Ok(Value::Null);};let path=f.into_path().map_err(|e|e.to_string())?.canonicalize().map_err(|e|e.to_string())?;if sources.len()>=64{return Err("원본 폴더는 64개까지 등록합니다.".into());}if !sources.iter().any(|s|s.path==path){sources.push(Source{id:uuid::Uuid::new_v4().to_string(),path});}},"remove"=>sources.retain(|s|Some(&s.id)!=source_id.as_ref()),"list"|"scan"=>(),_=>return Err("원본 폴더 동작 오류".into())}
 if ["choose","remove"].contains(&action.as_str()){let p=config(&app)?;let temp=p.with_extension("tmp");fs::write(&temp,serde_json::to_vec(&sources).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;crate::media::replace(&temp,&p)?;}
 if action!="scan"{return Ok(serde_json::json!({"sources":sources}));}
 let source=sources.iter().find(|s|Some(&s.id)==source_id.as_ref()).ok_or("원본 폴더를 선택하세요.")?;
 let imported=app.state::<crate::core::CoreState>().music_import_fingerprints(&session)?;
 let mut stack=vec![(source.path.clone(),0usize)];let mut seen=HashSet::new();let mut entries=HashMap::new();let mut files=vec![];let mut already=0;let mut examined=0;
 while let Some((dir,depth))=stack.pop(){if depth>32||seen.len()>10000{return Err("폴더 깊이/개수 제한을 넘었습니다.".into());}if !seen.insert(dir.clone()){continue;}for e in fs::read_dir(dir).map_err(|e|e.to_string())?{let e=e.map_err(|e|e.to_string())?;let m=fs::symlink_metadata(e.path()).map_err(|e|e.to_string())?;if link(&m){continue;}if m.is_dir(){stack.push((e.path(),depth+1));continue;}if !m.is_file(){continue;}let p=e.path();let ext=p.extension().unwrap_or_default().to_string_lossy().to_lowercase();if !["mp3","m4a","wav","ogg","flac","aac"].contains(&ext.as_str()){continue;}examined+=1;if examined>10000{return Err("한 폴더는 1만 곡까지 스캔합니다.".into());}let path=p.canonicalize().map_err(|e|e.to_string())?;if !path.starts_with(&source.path){continue;}let stamp=modified(&m);let fingerprint=format!("{:x}",Sha256::digest(format!("{}\0{}\0{}\0{}",source.id,path.to_string_lossy(),m.len(),stamp).as_bytes()));if imported.contains(&fingerprint){already+=1;continue;}let token=uuid::Uuid::new_v4().to_string();files.push(serde_json::json!({"token":token,"name":path.file_name().unwrap_or_default().to_string_lossy(),"relativePath":path.strip_prefix(&source.path).unwrap_or(&path).to_string_lossy(),"size":m.len(),"fingerprint":fingerprint}));entries.insert(token,Entry{path,size:m.len(),modified:stamp,session:session.clone()});}}
 app.state::<crate::core::CoreState>().check_music_session(&session)?;*app.state::<SourceState>().0.lock().map_err(|e|e.to_string())?=entries;Ok(serde_json::json!({"sources":sources,"files":files,"alreadyImported":already}))
 }).await.map_err(|e|e.to_string())?
}
use serde_json::Value;
#[tauri::command]
pub async fn music_source_read(
    window: tauri::Window,
    session: String,
    token: String,
    offset: u64,
    length: u64,
) -> Result<String, String> {
    if window.label() != "main" || length > 1024 * 1024 {
        return Err("음악 읽기 범위/권한 오류".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::core::CoreState>()
            .check_music_session(&session)?;
        let entry = app
            .state::<SourceState>()
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .get(&token)
            .cloned()
            .ok_or("원본 선택이 만료되었습니다. 다시 스캔하세요.")?;
        if entry.session != session
            || entry.path.canonicalize().map_err(|e| e.to_string())? != entry.path
            || link(&fs::symlink_metadata(&entry.path).map_err(|e| e.to_string())?)
        {
            return Err("원본 경로/세션이 변경되었습니다.".into());
        }
        let mut file = fs::File::open(entry.path).map_err(|e| e.to_string())?;
        let m = file.metadata().map_err(|e| e.to_string())?;
        if m.len() != entry.size || modified(&m) != entry.modified || offset > entry.size {
            return Err("원본 파일이 변경되었습니다. 다시 스캔하세요.".into());
        }
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| e.to_string())?;
        let mut bytes = vec![0u8; length.min(entry.size - offset) as usize];
        file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}
