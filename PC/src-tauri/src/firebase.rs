use archive_firebase::{bundled_desktop_metadata, DesktopMetadata, LoginFlow};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Manager, State};
struct Active {
    id: String,
    flow: Option<LoginFlow>,
    cancelled: Arc<AtomicBool>,
}
pub struct FirebaseState {
    active: Mutex<Option<Active>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigStatus {
    project_id: String,
    desktop_configured: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    id: String,
    authorization_url: String,
}
fn metadata() -> Result<DesktopMetadata, String> {
    bundled_desktop_metadata()
}
#[tauri::command]
pub fn firebase_config_status() -> ConfigStatus {
    ConfigStatus {
        project_id: archive_firebase::config().project_id,
        desktop_configured: metadata().is_ok(),
    }
}
#[tauri::command]
pub fn firebase_begin_google(state: State<'_, FirebaseState>) -> Result<LoginRequest, String> {
    let mut guard = state.active.lock().map_err(|_| "로그인 상태 잠금 오류")?;
    if guard.is_some() {
        return Err("이미 로그인이 진행 중입니다.".into());
    }
    let flow = LoginFlow::new(metadata()?)?;
    let result = LoginRequest {
        id: flow.id.clone(),
        authorization_url: flow.authorization_url(),
    };
    *guard = Some(Active {
        id: flow.id.clone(),
        cancelled: flow.cancelled.clone(),
        flow: Some(flow),
    });
    Ok(result)
}
#[tauri::command]
pub async fn firebase_finish_google(
    id: String,
    state: State<'_, FirebaseState>,
    app: tauri::AppHandle,
) -> Result<String, String> {
    let flow = {
        let mut guard = state.active.lock().map_err(|_| "로그인 상태 잠금 오류")?;
        let active = guard
            .as_mut()
            .filter(|v| v.id == id)
            .ok_or("진행 중인 로그인 요청이 아닙니다.")?;
        active
            .flow
            .take()
            .ok_or("이미 로그인 응답을 기다리고 있습니다.")?
    };
    let result = tauri::async_runtime::spawn_blocking(move || flow.finish())
        .await
        .map_err(|_| "로그인 처리 작업 실패".to_string())
        .and_then(|v| v);
    let mut guard = state.active.lock().map_err(|_| "로그인 상태 잠금 오류")?;
    if guard.as_ref().is_some_and(|v| v.id == id) {
        *guard = None;
    }
    if result.is_ok() {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    result
}
#[tauri::command]
pub fn firebase_cancel_google(id: String, state: State<'_, FirebaseState>) -> Result<(), String> {
    let mut guard = state.active.lock().map_err(|_| "로그인 상태 잠금 오류")?;
    if guard.as_ref().is_some_and(|v| v.id == id) {
        if let Some(active) = guard.take() {
            active.cancelled.store(true, Ordering::SeqCst);
        }
    }
    Ok(())
}
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    app.manage(FirebaseState {
        active: Mutex::new(None),
    });
    Ok(())
}
