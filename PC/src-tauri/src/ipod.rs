use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Emitter, Manager};
#[derive(Default)]
pub struct IpodState(Mutex<Value>);
fn allowed(w: &tauri::Window) -> Result<(), String> {
    if ["main", "ipod-player"].contains(&w.label()) {
        Ok(())
    } else {
        Err("미니플레이어 창만 조작할 수 있습니다.".into())
    }
}
#[tauri::command]
pub fn ipod_publish(
    window: tauri::Window,
    snapshot: Value,
    catalogue: Option<Value>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("기본 플레이어만 재생 상태를 게시할 수 있습니다.".into());
    }
    if snapshot.to_string().len() > 200000
        || catalogue
            .as_ref()
            .is_some_and(|v| v.to_string().len() > 24 * 1024 * 1024)
    {
        return Err("미니플레이어 상태 크기 초과".into());
    }
    let state = window.state::<IpodState>();
    let mut value = state.0.lock().map_err(|e| e.to_string())?;
    if !value.is_object() {
        *value = json!({});
    }
    value["snapshot"] = snapshot.clone();
    let changed = catalogue.clone();
    if let Some(c) = catalogue {
        value["catalogue"] = c;
    }
    window
        .app_handle()
        .emit_to(
            "ipod-player",
            "ipod:state",
            json!({"snapshot":snapshot,"catalogue":changed}),
        )
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn ipod_get(window: tauri::Window) -> Result<Value, String> {
    allowed(&window)?;
    let state = window.state::<IpodState>();
    let value = state.0.lock().map_err(|e| e.to_string())?.clone();
    Ok(value)
}
#[tauri::command]
pub fn ipod_action(
    window: tauri::Window,
    action: String,
    value: Option<Value>,
) -> Result<(), String> {
    allowed(&window)?;
    if ![
        "toggle",
        "next",
        "previous",
        "seek",
        "volume",
        "shuffle",
        "repeat",
        "select",
        "select-list",
        "refresh",
        "show-main",
    ]
    .contains(&action.as_str())
    {
        return Err("미니플레이어 동작 오류".into());
    }
    if action == "select-list" {
        let v = value.as_ref().ok_or("곡 목록 오류")?;
        let ids = v["ids"].as_array().ok_or("곡 목록 오류")?;
        let first = v["first"].as_u64().ok_or("곡 위치 오류")?;
        if ids.len() > 200000
            || first as usize >= ids.len()
            || ids
                .iter()
                .any(|id| !id.as_str().is_some_and(|id| id.len() <= 128))
        {
            return Err("곡 목록 크기/위치 오류".into());
        }
    }
    if action == "select"
        && !value
            .as_ref()
            .and_then(Value::as_str)
            .is_some_and(|s| s.len() <= 128)
    {
        return Err("곡 ID 오류".into());
    }
    if ["seek", "volume"].contains(&action.as_str())
        && !value.as_ref().and_then(Value::as_f64).is_some_and(|n| {
            n.is_finite() && n >= 0. && n <= if action == "volume" { 1. } else { 31536000. }
        })
    {
        return Err("재생 값 오류".into());
    }
    if action == "show-main" {
        if let Some(w) = window.app_handle().get_window("main") {
            w.show().map_err(|e| e.to_string())?;
            w.unminimize().map_err(|e| e.to_string())?;
            w.set_focus().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    window
        .app_handle()
        .emit_to(
            "main",
            "ipod:action",
            json!({"action":action,"value":value}),
        )
        .map_err(|e| e.to_string())
}
