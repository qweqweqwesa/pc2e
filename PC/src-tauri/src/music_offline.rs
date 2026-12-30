//! User-selected PC copies. External originals and track identities remain unchanged.
use serde_json::{json, Value};
use std::{fs, path::PathBuf};
use tauri::{Emitter, Manager};
fn dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let p = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("music-offline");
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(p)
}
pub fn path(app: &tauri::AppHandle, data: &Value) -> Result<PathBuf, String> {
    let name = data["offlineFile"]["name"]
        .as_str()
        .ok_or("PC 보관본 없음")?;
    let (stem, ext) = name.rsplit_once('.').ok_or("PC 보관 경로 오류")?;
    if stem.len() != 64 || !stem.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("PC 보관 경로 오류".into());
    }
    if !["mp3", "m4a", "wav", "ogg", "flac", "aac"].contains(&ext) {
        return Err("PC 보관 형식 오류".into());
    }
    let root = dir(app)?.canonicalize().map_err(|e| e.to_string())?;
    let p = root
        .join(name)
        .canonicalize()
        .map_err(|_| "PC 보관본을 찾을 수 없습니다.")?;
    if !p.starts_with(root) || !p.is_file() {
        return Err("PC 보관 경로 오류".into());
    }
    Ok(p)
}
#[tauri::command]
pub async fn music_offline_store(
    window: tauri::Window,
    session: String,
    track_id: String,
    keep: bool,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("PC 보관은 기본 창에서 진행하세요.".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{let state=app.state::<crate::music_collections::CollectionsState>();let _guard=state.0.lock().map_err(|e|e.to_string())?;let core=app.state::<crate::core::CoreState>();let r=core.music_record(&session,&track_id)?;if !r.data["removedAt"].is_null(){return Err("제거된 곡입니다.".into());}if !keep{let old=path(&app,&r.data).ok();let mut data=r.data;data.as_object_mut().unwrap().remove("offlineFile");let saved=core.replace_music_record(&session,data,r.revision)?;let warning=old.and_then(|p|fs::remove_file(p).err().map(|e|e.to_string()));let _=app.emit("core:changed","track");return Ok(json!({"record":saved,"warning":warning}));}
if path(&app,&r.data).is_ok(){return Ok(json!({"alreadyStored":true}));}let source=crate::music::managed_path(&app,&session,&track_id)?;let ext=source.extension().ok_or("음악 확장자 오류")?.to_string_lossy().to_lowercase();if !["mp3","m4a","wav","ogg","flac","aac"].contains(&ext.as_str()){return Err("음악 확장자 오류".into());}let root=dir(&app)?;let(target,expected,size)=archive_audio::store_copy(&source,&root,&ext)?;let name=target.file_name().ok_or("PC 보관 파일명 오류")?.to_string_lossy().to_string();if core.music_record(&session,&track_id).map(|r|r.revision).ok()!=Some(r.revision){let _=fs::remove_file(&target);return Err("곡 정보가 변경되었습니다. 다시 시도하세요.".into());}let mut data=r.data;data["offlineFile"]=json!({"name":name,"hash":expected,"size":size,"savedAt":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()});match core.replace_music_record(&session,data,r.revision){Ok(saved)=>{let _=app.emit("core:changed","track");Ok(json!({"record":saved}))},Err(e)=>{let _=fs::remove_file(target);Err(e)}}}).await.map_err(|e|e.to_string())?
}
