//! Shared action presets are local settings, not account/server records.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, sync::Mutex};
use tauri::Manager;
#[derive(Default)]
pub struct ActionState(Mutex<()>);
fn path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("music-actions.json"))
}
fn read(app: &tauri::AppHandle) -> Result<(Value, String), String> {
    let p = path(app)?;
    if !p.exists() {
        return Ok((json!([]), String::new()));
    }
    if fs::metadata(&p).map_err(|e| e.to_string())?.len() > 256000 {
        return Err("액션 설정 크기 초과".into());
    }
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    Ok((
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
        format!("{:x}", Sha256::digest(bytes)),
    ))
}
fn check(window: &tauri::Window, session: &str) -> Result<(), String> {
    if window.label() != "main" {
        return Err("기본 창에서 액션을 관리하세요.".into());
    }
    window
        .state::<crate::core::CoreState>()
        .check_music_session(session)
}
#[tauri::command]
pub fn music_actions_load(window: tauri::Window, session: String) -> Result<Value, String> {
    check(&window, &session)?;
    let state = window.state::<ActionState>();
    let _lock = state.0.lock().map_err(|e| e.to_string())?;
    let (groups, revision) = read(window.app_handle())?;
    Ok(json!({"groups":groups,"revision":revision}))
}
#[tauri::command]
pub fn music_actions_save(
    window: tauri::Window,
    session: String,
    groups: Value,
    expected_revision: String,
) -> Result<Value, String> {
    check(&window, &session)?;
    let state = window.state::<ActionState>();
    let _lock = state.0.lock().map_err(|e| e.to_string())?;
    let app = window.app_handle();
    let bytes = serde_json::to_vec(&groups).map_err(|e| e.to_string())?;
    if bytes.len() > 256000
        || !groups.as_array().is_some_and(|a| {
            a.len() <= 100
                && a.iter().all(|g| {
                    g["id"].as_str().is_some_and(|s| s.len() <= 100)
                        && g["name"]
                            .as_str()
                            .is_some_and(|s| !s.trim().is_empty() && s.len() <= 480)
                        && g["actions"].as_array().is_some_and(|a| a.len() <= 64)
                })
        })
    {
        return Err("액션 그룹 형식/크기 오류".into());
    }
    let (_, revision) = read(app)?;
    if revision != expected_revision {
        return Err(
            "다른 창에서 액션 그룹이 변경되었습니다. 편집기를 다시 열고 확인하세요.".into(),
        );
    }
    let p = path(app)?;
    let parent = p.parent().ok_or("액션 저장 경로 오류")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    use std::io::Write;
    temp.write_all(&bytes).map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    check(&window, &session)?;
    let (file, path) = temp.keep().map_err(|e| e.to_string())?;
    drop(file);
    if let Err(e) = crate::media::replace(&path, &p) {
        let _ = fs::remove_file(path);
        return Err(e);
    }
    Ok(json!({"revision":format!("{:x}",Sha256::digest(bytes))}))
}
