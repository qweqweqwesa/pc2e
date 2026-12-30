use serde_json::{json, Value};
use std::{path::PathBuf, sync::{Mutex, atomic::{AtomicBool, Ordering}}};
use tauri::{Manager, State};
pub struct BootState(pub Mutex<(String, bool)>);
#[derive(Default)]
pub struct StartupWindow(AtomicBool);
impl StartupWindow {
    pub fn is_ready(&self) -> bool { self.0.load(Ordering::Acquire) }
}
#[tauri::command]
pub fn core_boot_reveal(window: tauri::Window, state: State<'_, StartupWindow>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("기본 창에서 실행하세요.".into());
    }
    window.show().map_err(|error| error.to_string())?;
    state.0.store(true, Ordering::Release);
    Ok(())
}
fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}
#[tauri::command]
pub fn core_boot_status(
    app: tauri::AppHandle,
    state: State<'_, BootState>,
) -> Result<Value, String> {
    let status = state.0.lock().map_err(|e| e.to_string())?;
    Ok(
        json!({"error":status.0,"restored":status.1,"canRestore":!status.0.is_empty()&&!status.1&&app.try_state::<crate::core::CoreState>().is_none()}),
    )
}
#[tauri::command]
pub fn core_boot_backups(window: tauri::Window, app: tauri::AppHandle) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("기본 창에서 복구하세요.".into());
    }
    let root = folder(&app)?.join("backups");
    let mut items = vec![];
    for name in ["automatic", "manual", "before-restore", "conflicts", "before-delete"] {
        for item in crate::core::backup_entries(&root.join(name))? {
            let mut v = serde_json::to_value(item).map_err(|e| e.to_string())?;
            v["id"] = json!(format!(
                "{name}/{}",
                v["id"].as_str().ok_or("백업 ID 오류")?
            ));
            items.push(v);
        }
    }
    Ok(json!(items))
}
#[tauri::command]
pub async fn core_boot_restore(
    id: String,
    window: tauri::Window,
    app: tauri::AppHandle,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<BootState>();

        if window.label() != "main" || app.try_state::<crate::core::CoreState>().is_some() {
            return Err("열린 저장소에는 시작 복구를 적용할 수 없습니다.".into());
        }
        let mut status = state.0.lock().map_err(|e| e.to_string())?;
        if status.0.is_empty() || status.1 {
            return Err("복구할 수 없는 상태입니다.".into());
        }
        let root = folder(&app)?;
        let (name, file) = id.split_once('/').ok_or("백업 ID 오류")?;
        if !["automatic", "manual", "before-restore", "conflicts", "before-delete"].contains(&name)
            || file.contains(['/', '\\'])
            || !crate::core::backup_entries(&root.join("backups").join(name))?
                .iter()
                .any(|e| {
                    serde_json::to_value(e)
                        .ok()
                        .and_then(|v| v["id"].as_str().map(String::from))
                        .as_deref()
                        == Some(file)
                })
        {
            return Err("백업 ID 오류".into());
        }
        let safe = archive_core::recover_closed_database(
            &root.join("archive-v2.sqlite3"),
            &root.join("backups").join(name).join(file),
        )?;
        status.1 = true;
        Ok(format!(
            "복원했습니다. 앱을 완전히 닫고 다시 실행하세요. 원본 보존 위치: {}",
            safe.display()
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn core_boot_diagnostic(
    window: tauri::Window,
    app: tauri::AppHandle,
    state: State<'_, BootState>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("기본 창에서 확인하세요.".into());
    }
    let s = state.0.lock().map_err(|e| e.to_string())?;
    Ok(
        json!({"version":env!("CARGO_PKG_VERSION"),"stage":"native-startup","error":s.0,"restored":s.1,"dataDirectory":folder(&app)?.to_string_lossy()}),
    )
}
