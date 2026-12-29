use archive_session::{Vault, WindowsProtection};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{Manager, State};
struct Store {
    vault: Vault<WindowsProtection>,
    generation: String,
}
pub struct SessionState(Mutex<Store>);
#[derive(Serialize)]
pub struct Snapshot {
    generation: String,
    value: Option<String>,
}
fn main_window(window: &tauri::Window) -> Result<(), String> {
    if window.label() != "main" {
        return Err("로그인 보관은 기본 창에서만 사용할 수 있습니다.".into());
    }
    Ok(())
}
#[tauri::command]
pub fn session_load(
    window: tauri::Window,
    state: State<'_, SessionState>,
) -> Result<Snapshot, String> {
    main_window(&window)?;
    let store = state.0.lock().map_err(|_| "로그인 저장소 잠금 오류")?;
    Ok(Snapshot {
        generation: store.generation.clone(),
        value: store.vault.read_auth()?,
    })
}
#[tauri::command]
pub fn session_store(
    value: String,
    generation: String,
    window: tauri::Window,
    state: State<'_, SessionState>,
) -> Result<(), String> {
    main_window(&window)?;
    let store = state.0.lock().map_err(|_| "로그인 저장소 잠금 오류")?;
    if generation != store.generation {
        return Err("로그인이 지워졌습니다. 이전 로그인 저장 요청을 거부합니다.".into());
    }
    store.vault.write_auth(value)
}
#[tauri::command]
pub fn session_clear(
    generation: String,
    window: tauri::Window,
    state: State<'_, SessionState>,
) -> Result<String, String> {
    main_window(&window)?;
    let mut store = state.0.lock().map_err(|_| "로그인 저장소 잠금 오류")?;
    if generation != store.generation {
        return Err("로그인 보관 상태가 변경되었습니다.".into());
    }
    store.vault.clear()?;
    store.generation = uuid::Uuid::new_v4().to_string();
    Ok(store.generation.clone())
}
#[tauri::command]
pub fn session_forget(window: tauri::Window, state: State<'_, SessionState>) -> Result<(), String> {
    main_window(&window)?;
    let mut store = state.0.lock().map_err(|_| "로그인 저장소 잠금 오류")?;
    store.vault.clear()?;
    store.generation = uuid::Uuid::new_v4().to_string();
    Ok(())
}
#[tauri::command]
pub fn session_sync_enabled(
    session: String,
    window: tauri::Window,
    state: State<'_, SessionState>,
    core: State<'_, crate::core::CoreState>,
) -> Result<bool, String> {
    main_window(&window)?;
    core.with_account(&session, |uid| {
        state
            .0
            .lock()
            .map_err(|_| "로그인 저장소 잠금 오류")?
            .vault
            .sync_enabled(uid)
    })
}
#[tauri::command]
pub fn session_set_sync(
    enabled: bool,
    session: String,
    window: tauri::Window,
    state: State<'_, SessionState>,
    core: State<'_, crate::core::CoreState>,
) -> Result<(), String> {
    main_window(&window)?;
    core.with_account(&session, |uid| {
        state
            .0
            .lock()
            .map_err(|_| "로그인 저장소 잠금 오류")?
            .vault
            .set_sync(uid, enabled)
    })
}
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let config = archive_firebase::config();
    app.manage(SessionState(Mutex::new(Store {
        vault: Vault::new(
            app.path().app_data_dir()?.join("session"),
            config.project_id,
            config.api_key,
            WindowsProtection,
        ),
        generation: uuid::Uuid::new_v4().to_string(),
    })));
    Ok(())
}
