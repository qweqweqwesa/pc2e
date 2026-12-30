use archive_audio::{fingerprint, TagPatch};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Emitter, Manager};
#[derive(Default)]
pub struct EditState(Mutex<()>);
struct BackupGuard {
    path: PathBuf,
    keep: bool,
}
impl Drop for BackupGuard {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}
fn main(w: &tauri::Window) -> Result<(), String> {
    if w.label() == "main" {
        Ok(())
    } else {
        Err("고급 편집은 기본 창에서 진행하세요.".into())
    }
}
fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let p = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("music-edits");
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(p)
}
fn json_write(path: &Path, value: &Value) -> Result<(), String> {
    let temp = path.with_extension("tmp");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    crate::media::replace(&temp, path)
}
fn copy_atomic(from: &Path, to: &Path) -> Result<(), String> {
    let temp = to.with_file_name(format!(".archive-restore-{}", uuid::Uuid::new_v4()));
    fs::copy(from, &temp).map_err(|e| e.to_string())?;
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&temp)
        .map_err(|e| e.to_string())?
        .sync_all()
        .map_err(|e| e.to_string())?;
    let r = crate::media::replace(&temp, to);
    if r.is_err() {
        let _ = fs::remove_file(&temp);
    }
    r
}
fn db_patch(mut data: Value, info: &Value, patch: &TagPatch) -> Value {
    let map = [
        ("TITLE", "name"),
        ("ARTIST", "artist"),
        ("ALBUM", "album"),
        ("ALBUMARTIST", "albumArtist"),
        ("GENRE", "genre"),
        ("COMMENT", "comment"),
        ("COMPOSER", "composer"),
        ("LYRICS", "lyrics"),
    ];
    for (tag, key) in map {
        if patch.fields.contains_key(tag) {
            if let Some(v) = info["fields"][tag].as_str() {
                data[key] = json!(v);
            } else {
                data.as_object_mut().unwrap().remove(key);
            }
        }
    }
    for (tag, key) in [
        ("DATE", "year"),
        ("TRACKNUMBER", "trackNumber"),
        ("DISCNUMBER", "disc"),
    ] {
        if patch.fields.contains_key(tag) {
            let n = info["fields"][tag]
                .as_str()
                .and_then(|s| {
                    if tag == "DATE" {
                        s.get(..4)
                    } else {
                        s.split('/').next()
                    }
                })
                .and_then(|s| s.parse::<u32>().ok());
            if let Some(n) = n {
                data[key] = json!(n);
            } else {
                data.as_object_mut().unwrap().remove(key);
            }
        }
    }
    if let Some(art) = &patch.artwork {
        data.as_object_mut().unwrap().remove("artworkFile");
        if art.is_empty() {
            data.as_object_mut().unwrap().remove("artwork");
        } else {
            data["artwork"] = json!(art);
        }
    }
    data
}
#[tauri::command]
pub async fn music_tag_inspect(
    window: tauri::Window,
    session: String,
    track_id: String,
) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{let record=app.state::<crate::core::CoreState>().music_record(&session,&track_id)?;let path=crate::music::managed_path(&app,&session,&track_id)?;let before=fingerprint(&path)?;let info=archive_audio::inspect(&path)?;if fingerprint(&path)?!=before{return Err("읽는 동안 음악 파일이 변경되었습니다.".into());}app.state::<crate::core::CoreState>().check_music_session(&session)?;Ok(json!({"record":record,"fingerprint":before,"info":info,"fileName":path.file_name().unwrap_or_default().to_string_lossy()}))}).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub async fn music_tag_apply(
    window: tauri::Window,
    session: String,
    track_id: String,
    expected_revision: i64,
    expected_hash: String,
    patch: TagPatch,
    file_stem: Option<String>,
) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{
 let state=app.state::<EditState>();let _lock=state.0.lock().map_err(|e|e.to_string())?;let core=app.state::<crate::core::CoreState>();let record=core.music_record(&session,&track_id)?;
 if record.data.get("externalFile").is_some(){return Err("외부 연결 원본의 파일 편집은 지원하지 않습니다. PC 보관함에 복사한 파일을 편집하세요.".into());}if record.revision!=expected_revision{return Err("곡 정보가 변경되었습니다. 미리보기를 다시 만드세요.".into());}let source=crate::music::managed_path(&app,&session,&track_id)?;if fingerprint(&source)?!=expected_hash{return Err("파일이 변경되었습니다. 태그를 다시 읽으세요.".into());}
 let extension=source.extension().and_then(|s|s.to_str()).ok_or("음악 확장자 오류")?;let mut dest=source.clone();if let Some(stem)=file_stem{if record.data.get("mediaFile").is_none(){return Err("이 파일의 경로 표현은 파일명 변경을 지원하지 않습니다.".into());}let safe=archive_media::safe_component(&stem,"track");dest=source.with_file_name(format!("{safe}.{extension}"));if dest.exists()&&dest.canonicalize().map_err(|e|e.to_string())?!=source{return Err("같은 이름의 파일이 이미 있습니다.".into());}}
 let token=uuid::Uuid::new_v4().to_string();let backup_dir=folder(&app)?.join(&token);fs::create_dir(&backup_dir).map_err(|e|e.to_string())?;let mut backup_guard=BackupGuard{path:backup_dir.clone(),keep:false};let backup=backup_dir.join("original.bin");fs::copy(&source,&backup).map_err(|e|e.to_string())?;fs::OpenOptions::new().read(true).write(true).open(&backup).map_err(|e|e.to_string())?.sync_all().map_err(|e|e.to_string())?;
 if fingerprint(&backup)?!=expected_hash{return Err("백업 중에 원본 파일이 변경되었습니다.".into());}
 let mut staged=tempfile::Builder::new().prefix(".archive-edit-").suffix(&format!(".{extension}")).tempfile_in(source.parent().ok_or("음악 경로 오류")?).map_err(|e|e.to_string())?;fs::copy(&source,staged.path()).map_err(|e|e.to_string())?;
 let info=if patch.fields.is_empty()&&patch.artwork.is_none(){archive_audio::inspect(staged.path())?}else{archive_audio::write_tags(staged.path(),&patch)?};
 for (k,v)in &patch.fields{if let Some(want)=v{if !want.is_empty(){let got=info["fields"][k].as_str().unwrap_or("");let equal=got==want||["TRACKNUMBER","DISCNUMBER"].contains(&k.as_str())&&got.parse::<u32>().ok()==want.parse::<u32>().ok();if !equal{return Err(format!("이 파일 형식에 태그를 정확히 저장하지 못했습니다: {k}"));}}}}
 let after_hash=fingerprint(staged.path())?;let mut data=db_patch(record.data.clone(),&info,&patch);if data["name"].as_str().unwrap_or("").is_empty(){data["name"]=json!(dest.file_stem().unwrap_or_default().to_string_lossy());}if data["album"].as_str().unwrap_or("").is_empty(){data["album"]=json!("가져온 음악");}if dest!=source{let relative=data["mediaFile"]["relativePath"].as_str().ok_or("보관 경로 오류")?;let parent=relative.rsplit_once('/').ok_or("보관 경로 오류")?.0;data["mediaFile"]["relativePath"]=json!(format!("{parent}/{}",dest.file_name().unwrap().to_string_lossy()));}data["size"]=json!(fs::metadata(staged.path()).map_err(|e|e.to_string())?.len());
 let mut manifest=json!({"id":token,"trackId":track_id,"before":record.data,"after":data,"beforeHash":expected_hash,"afterHash":after_hash,"beforeName":source.file_name().unwrap().to_string_lossy(),"afterName":dest.file_name().unwrap().to_string_lossy(),"created":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs(),"status":"prepared"});json_write(&backup_dir.join("manifest.json"),&manifest)?;backup_guard.keep=true;
 if core.music_record(&session,&track_id)?.revision!=expected_revision||fingerprint(&source)?!=expected_hash{return Err("저장 직전에 파일/곡 정보가 변경되었습니다.".into());}staged.as_file_mut().sync_all().map_err(|e|e.to_string())?;
 if dest==source{let (file,temp)=staged.keep().map_err(|e|e.to_string())?;drop(file);if let Err(e)=crate::media::replace(&temp,&dest){let _=fs::remove_file(temp);return Err(e);}}
 else{staged.persist_noclobber(&dest).map_err(|e|e.error.to_string())?;}
 let updated=match core.replace_music_record(&session,data,expected_revision){Ok(v)=>v,Err(e)=>{if dest==source{copy_atomic(&backup,&source).map_err(|r|format!("DB 저장 실패: {e}; 파일 복구 실패: {r}. 백업 {token}"))?;}else{let _=fs::remove_file(&dest);}return Err(e);}};
 let warning=if dest!=source{fs::remove_file(&source).err().map(|e|format!("이전 보관 파일이 남았습니다: {e}"))}else{None};manifest["status"]=json!("complete");manifest["revision"]=json!(updated.revision);let log_error=json_write(&backup_dir.join("manifest.json"),&manifest).err();let _=app.emit("core:changed","track");Ok(json!({"record":updated,"backup":token,"warning":warning.or(log_error)}))
 }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub async fn music_tag_history(window: tauri::Window, session: String) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{app.state::<crate::core::CoreState>().check_music_session(&session)?;let mut rows=vec![];for e in fs::read_dir(folder(&app)?).map_err(|e|e.to_string())?{let p=e.map_err(|e|e.to_string())?.path().join("manifest.json");if let Ok(bytes)=fs::read(p){if bytes.len()<8*1024*1024{if let Ok(v)=serde_json::from_slice::<Value>(&bytes){rows.push(json!({"id":v["id"],"trackId":v["trackId"],"title":v["before"]["name"],"created":v["created"],"status":v["status"]}));}}}}rows.sort_by_key(|r|std::cmp::Reverse(r["created"].as_u64().unwrap_or(0)));rows.truncate(50);Ok(json!(rows))}).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub async fn music_tag_restore(
    window: tauri::Window,
    session: String,
    token: String,
) -> Result<Value, String> {
    main(&window)?;
    uuid::Uuid::parse_str(&token).map_err(|_| "백업 ID 오류")?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<EditState>();
        let _lock = state.0.lock().map_err(|e| e.to_string())?;
        let dir = folder(&app)?.join(&token);
        if fs::metadata(dir.join("manifest.json"))
            .map_err(|e| e.to_string())?
            .len()
            > 8 * 1024 * 1024
        {
            return Err("백업 정보 크기 초과".into());
        }
        let mut m: Value = serde_json::from_slice(
            &fs::read(dir.join("manifest.json")).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        if m["status"] == "restored" {
            return Err("이미 복원한 작업입니다.".into());
        }
        if fingerprint(&dir.join("original.bin"))? != m["beforeHash"].as_str().unwrap_or("") {
            return Err("백업 무결성 오류".into());
        }
        let id = m["trackId"].as_str().ok_or("백업 곡 ID 오류")?;
        let core = app.state::<crate::core::CoreState>();
        let record = core.music_record(&session, id)?;
        if record.data != m["after"] && record.data != m["before"] {
            return Err("다른 편집이 적용되어 자동으로 덮어쓸 수 없습니다.".into());
        }
        let path = crate::music::managed_path(&app, &session, id)?;
        let hash = fingerprint(&path)?;
        if hash != m["afterHash"].as_str().unwrap_or("")
            && hash != m["beforeHash"].as_str().unwrap_or("")
        {
            return Err("파일이 변경되어 덮어쓰지 않습니다.".into());
        }
        let name = m["beforeName"]
            .as_str()
            .filter(|s| !s.contains(['\\', '/']) && !s.is_empty() && *s != ".." && *s != ".")
            .ok_or("백업 파일명 오류")?;
        let dest = path.with_file_name(name);
        if dest != path && dest.exists() {
            return Err("복원 이름의 파일이 이미 있습니다.".into());
        }
        let rollback = dir.join("rollback.bin");
        fs::copy(&path, &rollback).map_err(|e| e.to_string())?;
        copy_atomic(&dir.join("original.bin"), &dest)?;
        let restored =
            match core.replace_music_record(&session, m["before"].clone(), record.revision) {
                Ok(r) => r,
                Err(e) => {
                    if dest == path {
                        copy_atomic(&rollback, &path)?;
                    } else {
                        let _ = fs::remove_file(&dest);
                    }
                    return Err(e);
                }
            };
        if dest != path {
            let _ = fs::remove_file(path);
        }
        let _ = fs::remove_file(rollback);
        m["status"] = json!("restored");
        json_write(&dir.join("manifest.json"), &m)?;
        let _ = app.emit("core:changed", "track");
        Ok(json!(restored))
    })
    .await
    .map_err(|e| e.to_string())?
}
