use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Manager, Window};
struct ArcadeState(Mutex<Connection>);
fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|p| p.join("arcade"))
        .map_err(|e| e.to_string())
}
fn owner(window: &Window, session: &str) -> Result<String, String> {
    if window.label() != "main" {
        return Err("메인 창에서만 사용할 수 있습니다.".into());
    }
    window
        .state::<crate::core::CoreState>()
        .media_owner(session)
}
use crate::arcade_keys::key_valid;
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let path = root(app.handle())?;
    std::fs::create_dir_all(&path)?;
    let db = Connection::open(path.join("arcade.sqlite3"))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS records(owner TEXT NOT NULL,key TEXT NOT NULL,revision INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(owner,key));")?;
    app.manage(ArcadeState(Mutex::new(db)));
    Ok(())
}
#[tauri::command]
pub fn arcade_read(window: Window, session: String, key: String) -> Result<Value, String> {
    let owner = owner(&window, &session)?;
    key_valid(&key)?;
    let state = window.state::<ArcadeState>();
    let db = state.0.lock().map_err(|e| e.to_string())?;
    let row: Option<(String, i64)> = db
        .query_row(
            "SELECT data,revision FROM records WHERE owner=?1 AND key=?2",
            params![owner, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match row {
        Some((data, revision)) => Ok(
            json!({"data":serde_json::from_str::<Value>(&data).map_err(|e|e.to_string())?,"revision":revision}),
        ),
        None => Ok(json!({"data":null,"revision":0})),
    }
}
#[tauri::command]
pub fn arcade_write(
    window: Window,
    session: String,
    key: String,
    data: Value,
    expected_revision: i64,
) -> Result<(), String> {
    let owner = owner(&window, &session)?;
    key_valid(&key)?;
    let text = serde_json::to_string(&data).map_err(|e| e.to_string())?;
    if text.len() > 4 * 1024 * 1024 || expected_revision < 0 {
        return Err("저장 크기 또는 버전 오류".into());
    }
    let state = window.state::<ArcadeState>();
    let db = state.0.lock().map_err(|e| e.to_string())?;
    let n=if expected_revision==0 {db.execute("INSERT OR IGNORE INTO records(owner,key,revision,data) VALUES(?1,?2,1,?3)",params![owner,key,text])}else{db.execute("UPDATE records SET revision=revision+1,data=?3 WHERE owner=?1 AND key=?2 AND revision=?4",params![owner,key,text,expected_revision])}.map_err(|e|e.to_string())?;
    if n != 1 {
        return Err("다른 창에서 게임 기록이 바뀌었습니다. 다시 열어 주세요.".into());
    }
    Ok(())
}
