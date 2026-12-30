use crate::core::CoreState;
use archive_media::{Import, Library, MediaFile, Settings};
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager, State};
use std::sync::{Arc,atomic::{AtomicBool,Ordering}};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;
use tauri_plugin_opener::OpenerExt;
struct Pending {
    import: Import,
    data: Value,
    session: String,
}
pub struct MusicStorage {
    library: Library,
    pending: HashMap<String, Pending>,
    finishing: HashMap<String,Arc<AtomicBool>>,
}
pub struct MusicState(Mutex<MusicStorage>);
fn main_only(window: &tauri::Window) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("음악 보관함 변경은 기본 창에서 진행하세요.".into())
    }
}
pub fn setup(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let library = Library::open(
        app.path().app_data_dir()?.join("music-library.json"),
        crate::storage::root(app.handle())?.join("music"),
    )?;
    let art = app.path().app_local_data_dir()?.join("music-art");
    fs::create_dir_all(&art)?;
    app.asset_protocol_scope().allow_directory(&art, false)?;
    app.manage(MusicState(Mutex::new(MusicStorage {
        library,
        pending: HashMap::new(),
        finishing: HashMap::new(),
    })));
    Ok(())
}
#[tauri::command]
pub fn music_library_settings(
    window: tauri::Window,
    state: State<'_, MusicState>,
) -> Result<Settings, String> {
    main_only(&window)?;
    Ok(state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .library
        .settings())
}
#[tauri::command]
pub async fn music_choose_library(
    window: tauri::Window,
    app: tauri::AppHandle,
) -> Result<Option<Settings>, String> {
    main_only(&window)?;
    let _ = app;
    Err("음악 보관 위치는 Archive 안으로 고정되어 있습니다.".into())
}
#[tauri::command]
pub fn music_reset_library(
    window: tauri::Window,
    state: State<'_, MusicState>,
) -> Result<Settings, String> {
    main_only(&window)?;
    state.0.lock().map_err(|e| e.to_string())?.library.reset()
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BeginResult {
    token: String,
    temp_path: PathBuf,
}
#[tauri::command]
pub fn music_import_begin(
    mut data: Value,
    extension: String,
    size: u64,
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
    core: State<'_, CoreState>,
    state: State<'_, MusicState>,
) -> Result<BeginResult, String> {
    main_only(&window)?;
    core.check_music_session(&session)?;
    let id = data
        .get("id")
        .and_then(Value::as_str)
        .ok_or("음악 ID 오류")?;
    uuid::Uuid::parse_str(id).map_err(|_| "음악 ID 오류")?;
    if !data.is_object() || data.to_string().len() > 4 * 1024 * 1024 {
        return Err("음악 정보가 너무 큽니다.".into());
    }
    data["libraryId"] = serde_json::json!(crate::music_collections::import_library(&app)?);
    let text = |key| data.get(key).and_then(Value::as_str).unwrap_or("");
    let artist = if text("albumArtist").is_empty() {
        text("artist")
    } else {
        text("albumArtist")
    };
    let mut state = state.0.lock().map_err(|e| e.to_string())?;
    if state.pending.len()+state.finishing.len() >= 4 {
        return Err("음악 가져오기가 이미 진행 중입니다.".into());
    }
    let import = state.library.begin(
        artist,
        text("album"),
        text("name"),
        data.get("disc")
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok()),
        data.get("trackNumber")
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok()),
        &extension,
        size,
    )?;
    let token = uuid::Uuid::new_v4().to_string();
    let temp_path = import.temp.path().to_path_buf();
    app.fs_scope()
        .allow_file(&temp_path)
        .map_err(|e| e.to_string())?;
    state.pending.insert(
        token.clone(),
        Pending {
            import,
            data,
            session,
        },
    );
    Ok(BeginResult { token, temp_path })
}
#[tauri::command]
pub fn music_import_abort(
    token: String,
    window: tauri::Window,
    app: tauri::AppHandle,
    state: State<'_, MusicState>,
) -> Result<(), String> {
    main_only(&window)?;
    let mut state=state.0.lock().map_err(|e|e.to_string())?;
    if let Some(cancel)=state.finishing.get(&token) {cancel.store(true,Ordering::Release);}
    if let Some(pending)=state.pending.remove(&token) {let _=app.fs_scope().forbid_file(pending.import.temp.path());}
    Ok(())
}
#[tauri::command]
pub async fn music_import_finish(token:String,session:String,window:tauri::Window,app:tauri::AppHandle)->Result<(),String> {
    main_only(&window)?;
    let cancel=Arc::new(AtomicBool::new(false));
    let pending={
        let state=app.state::<MusicState>();let mut storage=state.0.lock().map_err(|e|e.to_string())?;
        let pending=storage.pending.remove(&token).ok_or("음악 가져오기 요청이 만료되었습니다.")?;
        storage.finishing.insert(token.clone(),cancel.clone());pending
    };
    let work_app=app.clone();
    let result=tauri::async_runtime::spawn_blocking(move||finish_import(pending,session,&work_app,&cancel)).await.map_err(|e|e.to_string());
    app.state::<MusicState>().0.lock().map_err(|e|e.to_string())?.finishing.remove(&token);
    result?
}
fn import_cancelled(cancel:&AtomicBool)->Result<(),String> {
    if cancel.load(Ordering::Acquire) {Err("음악 가져오기를 중단했습니다.".into())} else {Ok(())}
}
fn import_fingerprint(path:&std::path::Path,cancel:&AtomicBool)->Result<String,String> {
    use sha2::{Digest,Sha256};use std::io::Read;
    let mut file=fs::File::open(path).map_err(|e|e.to_string())?;let mut hash=Sha256::new();let mut bytes=[0u8;65536];
    loop {import_cancelled(cancel)?;let count=file.read(&mut bytes).map_err(|e|e.to_string())?;if count==0 {break;}hash.update(&bytes[..count]);}
    import_cancelled(cancel)?;Ok(format!("{:x}",hash.finalize()))
}
fn finish_import(pending:Pending,session:String,app:&tauri::AppHandle,cancel:&AtomicBool)->Result<(),String> {
    let Pending{import,mut data,session:started}=pending;
    let _=app.fs_scope().forbid_file(import.temp.path());
    if started!=session {return Err("가져오는 동안 계정이 변경되었습니다. 다시 추가하세요.".into());}
    let core=app.state::<CoreState>();core.check_music_session(&session)?;import_cancelled(cancel)?;
    let size=import.temp.as_file().metadata().map_err(|e|e.to_string())?.len();
    // Hash the staging file before publication; cancel/error drops the unpublished Import.
    data["contentHash"]=serde_json::json!(import_fingerprint(import.temp.path(),cancel)?);
    core.check_music_session(&session)?;import_cancelled(cancel)?;
    let (media,path)=import.publish()?;
    let commit=(||->Result<(),String>{
        data["mediaFile"]=serde_json::to_value(media).map_err(|e|e.to_string())?;data["size"]=size.into();
        for key in ["blob","fileName"] {data.as_object_mut().ok_or("음악 정보 오류")?.remove(key);}
        crate::music_collections::cache_art(app,&mut data)?;import_cancelled(cancel)?;
        core.save_music_track(&session,data)
    })();
    if let Err(error)=commit {let _=fs::remove_file(&path);return Err(error);}
    let _=app.emit("core:changed","track");Ok(())
}
#[tauri::command]
pub fn music_track_source(
    track_id: String,
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
    core: State<'_, CoreState>,
    state: State<'_, MusicState>,
) -> Result<PathBuf, String> {
    main_only(&window)?;
    let path = resolve_track_path(&app, &core, &state, &session, &track_id)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| e.to_string())?;
    Ok(path)
}

#[tauri::command]
pub fn music_reveal_track(
    track_id: String,
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
    core: State<'_, CoreState>,
    state: State<'_, MusicState>,
) -> Result<(), String> {
    main_only(&window)?;
    let path = resolve_track_path(&app, &core, &state, &session, &track_id)?;
    if !path.is_file() {
        return Err("음악 파일을 찾을 수 없습니다.".into());
    }
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

pub(crate) fn resolve_track_path(
    app: &tauri::AppHandle,
    core: &CoreState,
    state: &MusicState,
    session: &str,
    track_id: &str,
) -> Result<PathBuf, String> {
    let data = core.music_track(session, track_id)?;
    if data.get("removedAt").is_some() {
        return Err("보관함에서 제거된 곡입니다.".into());
    }
    if let Ok(local) = crate::music_offline::path(app, &data) {
        Ok(local)
    } else if data.get("externalFile").is_some() {
        crate::music_collections::external_path(app, &data)
    } else {
        let locked = state.0.lock().map_err(|e| e.to_string())?;
        stored_track_path(app, &locked, &data)
    }
}

fn stored_track_path(
    app: &tauri::AppHandle,
    state: &MusicStorage,
    data: &Value,
) -> Result<PathBuf, String> {
    if let Some(media) = data.get("mediaFile").filter(|value| !value.is_null()) {
        return state.library.resolve(
            &serde_json::from_value::<MediaFile>(media.clone()).map_err(|e| e.to_string())?,
        );
    }
    let name = data
        .get("fileName")
        .and_then(Value::as_str)
        .ok_or("파일 정보 오류")?;
    let (id, extension) = name.rsplit_once('.').ok_or("파일 경로 오류")?;
    uuid::Uuid::parse_str(id).map_err(|_| "파일 경로 오류")?;
    if !["mp3", "m4a", "wav", "ogg", "flac", "aac"].contains(&extension) {
        return Err("파일 확장자 오류".into());
    }
    let root = std::fs::canonicalize(
        app.path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("media"),
    )
    .map_err(|e| e.to_string())?;
    let path = std::fs::canonicalize(root.join(name)).map_err(|e| e.to_string())?;
    if path.parent() != Some(root.as_path()) {
        return Err("음악 폴더 밖의 파일입니다.".into());
    }
    Ok(path)
}
#[tauri::command]
pub async fn music_remove_track(
    track_id: String,
    delete_file: bool,
    expected_revision: i64,
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
) -> Result<(), String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<CoreState>();
        let state = app.state::<MusicState>();
        let record = core.music_record(&session, &track_id)?;
        if record.revision != expected_revision || record.data.get("removedAt").is_some_and(|value| !value.is_null()) {
            return Err("곡 정보가 변경되었습니다. 다시 확인하세요.".to_string());
        }
        if delete_file && record.data.get("externalFile").is_some_and(|value| !value.is_null()) {
            return Err(
                "외부 연결 파일은 보관함에서만 제거할 수 있습니다. 원본은 삭제하지 않습니다."
                    .into(),
            );
        }
        let file = if delete_file {
            let state = state.0.lock().map_err(|e| e.to_string())?;
            let path = stored_track_path(&app, &state, &record.data)?;
            for other in
                crate::core::core_list("track".into(), session.clone(), app.state::<CoreState>())?
            {
                if other.id != track_id
                    && other.data.get("removedAt").map_or(true, Value::is_null)
                    && stored_track_path(&app, &state, &other.data).ok().as_ref() == Some(&path)
                {
                    return Err(
                        "다른 곡도 이 파일을 사용하고 있습니다. 목록에서만 제거하세요.".into(),
                    );
                }
            }
            Some(path)
        } else {
            None
        };
        let mut removed = record.data.clone();
        removed["removedAt"] = uuid::Uuid::new_v4().to_string().into();
        let marked = core.replace_music_record(&session, removed, expected_revision)?;
        if let Some(path) = file {
            if let Err(error) = trash::delete(&path) {
                let restored = core.replace_music_record(&session, record.data, marked.revision);
                let _ = app.emit("core:changed", "track");
                return Err(format!(
                    "휴지통으로 이동하지 못했습니다. {} {}",
                    error,
                    if restored.is_ok() {
                        "보관함 항목을 유지했습니다."
                    } else {
                        "보관함 상태를 다시 확인하세요."
                    }
                ));
            }
        }
        let _ = app.emit("core:changed", "track");
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn managed_path(
    app: &tauri::AppHandle,
    session: &str,
    id: &str,
) -> Result<PathBuf, String> {
    let data = app.state::<CoreState>().music_track(session, id)?;
    if data.get("removedAt").is_some() {
        return Err("제거된 곡입니다.".into());
    }
    if data.get("externalFile").is_some() {
        return crate::music_collections::external_path(app, &data);
    }
    let state = app.state::<MusicState>();
    let state = state.0.lock().map_err(|e| e.to_string())?;
    stored_track_path(app, &state, &data)
}
#[tauri::command]
pub async fn music_export_playlist(
    window: tauri::Window,
    session: String,
    name: String,
    ids: Vec<String>,
) -> Result<(), String> {
    main_only(&window)?;
    if ids.len() > 10000 {
        return Err("한 목록은 1만 곡까지 내보냅니다.".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<CoreState>().check_music_session(&session)?;
        let safe = archive_media::safe_component(&name, "playlist");
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(format!("{safe}.m3u8"))
            .add_filter("M3U8", &["m3u8"])
            .blocking_save_file()
        else {
            return Ok(());
        };
        let mut path = file.into_path().map_err(|e| e.to_string())?;
        if path.extension().is_none() {
            path.set_extension("m3u8");
        }
        if !path
            .extension()
            .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case("m3u8"))
        {
            return Err("M3U8 확장자로 저장하세요.".into());
        }
        let mut text = String::from("#EXTM3U\n");
        for id in ids {
            let data = app.state::<CoreState>().music_track(&session, &id)?;
            let source = managed_path(&app, &session, &id)?;
            text.push_str(&format!(
                "#EXTINF:{},{}\n{}\n",
                data["duration"].as_f64().map(|n| n as i64).unwrap_or(-1),
                data["name"]
                    .as_str()
                    .unwrap_or("")
                    .replace(['\r', '\n'], " "),
                source.to_string_lossy()
            ));
        }
        let temp = path.with_file_name(format!(".archive-playlist-{}.tmp", uuid::Uuid::new_v4()));
        std::fs::write(&temp, text).map_err(|e| e.to_string())?;
        if let Err(e) = app.state::<CoreState>().check_music_session(&session) {
            let _ = std::fs::remove_file(&temp);
            return Err(e);
        }
        let result = crate::media::replace(&temp, &path);
        if result.is_err() {
            let _ = std::fs::remove_file(temp);
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod import_worker_tests {
    use super::*;
    #[test]
    fn cancellable_hash_matches_original_and_never_changes_source() {
        let file=tempfile::NamedTempFile::new().unwrap();fs::write(file.path(),vec![37u8;2*1024*1024]).unwrap();
        let flag=AtomicBool::new(false);let expected=archive_audio::fingerprint(file.path()).unwrap();
        assert_eq!(import_fingerprint(file.path(),&flag).unwrap(),expected);
        flag.store(true,Ordering::Release);assert!(import_fingerprint(file.path(),&flag).is_err());
        assert_eq!(archive_audio::fingerprint(file.path()).unwrap(),expected);
    }
}
