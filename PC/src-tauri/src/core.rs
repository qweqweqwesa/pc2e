use archive_core::{Database, Record, Scope, Status, SyncRecord};
const _: () = assert!(archive_core::DESKTOP_STORAGE_API_VERSION == 2);
use serde::Serialize;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, State};

pub struct Context {
    database: Database,
    uid: Option<String>,
    epoch: String,
    expires: u64,
    sync_paused: bool,
}
pub struct CoreState {
    context: Mutex<Context>,
    backup_directory: PathBuf,
    backup_error: Mutex<Option<String>>,
}
impl CoreState {
    pub fn media_owner(&self, session: &str) -> Result<String, String> {
        let ctx = self.context.lock().map_err(|e| e.to_string())?;
        Ok(match ctx.scope("bookmark", session)? {
            Scope::Account(uid) => format!("account:{uid}"),
            Scope::Guest => "guest".to_string(),
            _ => return Err("미디어 계정 오류".into()),
        })
    }
    pub fn check_music_session(&self, session: &str) -> Result<(), String> {
        self.context
            .lock()
            .map_err(|e| e.to_string())?
            .scope("track", session)?;
        Ok(())
    }
    pub fn music_import_fingerprints(
        &self,
        session: &str,
    ) -> Result<std::collections::HashSet<String>, String> {
        let ctx = self.context.lock().map_err(|e| e.to_string())?;
        let scope = ctx.scope("track", session)?;
        Ok(ctx
            .database
            .list(&scope, "track")?
            .into_iter()
            .filter(|r| r.data.get("removedAt").and_then(Value::as_str).is_none())
            .filter_map(|r| {
                r.data
                    .get("importFingerprint")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .collect())
    }
    pub fn music_records(&self, session: &str) -> Result<Vec<Record>, String> {
        let ctx = self.context.lock().map_err(|e| e.to_string())?;
        let scope = ctx.scope("track", session)?;
        ctx.database.list(&scope, "track")
    }
    pub fn music_external_exists(
        &self,
        session: &str,
        folder: &str,
        relative: &str,
    ) -> Result<bool, String> {
        let ctx = self.context.lock().map_err(|e| e.to_string())?;
        ctx.scope("track", session)?;
        ctx.database.music_external_exists(folder, relative)
    }
    pub fn music_track(&self, session: &str, id: &str) -> Result<Value, String> {
        let ctx = self.context.lock().map_err(|e| e.to_string())?;
        let scope = ctx.scope("track", session)?;
        ctx.database
            .get_record(&scope, "track", id)?
            .map(|r| r.data)
            .ok_or_else(|| "음악을 찾을 수 없습니다.".into())
    }
    pub fn save_music_track(&self, session: &str, data: Value) -> Result<(), String> {
        let id = data
            .get("id")
            .and_then(Value::as_str)
            .ok_or("음악 ID 오류")?
            .to_string();
        let mut ctx = self.context.lock().map_err(|e| e.to_string())?;
        let scope = ctx.scope("track", session)?;
        ctx.database.put(&scope, "track", &id, data, 0)?;
        Ok(())
    }
    pub fn music_record(&self, session: &str, id: &str) -> Result<Record, String> {
        let ctx = self.context.lock().map_err(|e| e.to_string())?;
        let scope = ctx.scope("track", session)?;
        ctx.database
            .get_record(&scope, "track", id)?
            .ok_or_else(|| "곡이 제거되었습니다.".into())
    }
    pub fn replace_music_record(
        &self,
        session: &str,
        data: Value,
        expected: i64,
    ) -> Result<Record, String> {
        let id = data["id"].as_str().ok_or("음악 ID 오류")?.to_string();
        let mut ctx = self.context.lock().map_err(|e| e.to_string())?;
        let scope = ctx.scope("track", session)?;
        ctx.database.put(&scope, "track", &id, data, expected)
    }
    pub fn with_account<T>(
        &self,
        session: &str,
        work: impl FnOnce(&str) -> Result<T, String>,
    ) -> Result<T, String> {
        let ctx = self.context.lock().map_err(|_| "계정 상태 잠금 오류")?;
        match ctx.scope("note", session)? {
            Scope::Account(uid) => work(&uid),
            _ => Err("검증된 계정으로 먼저 연결하세요.".into()),
        }
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    epoch: String,
    uid: Option<String>,
    sync_paused: bool,
}
impl Context {
    fn session(&self) -> Session {
        Session {
            epoch: self.epoch.clone(),
            uid: self.uid.clone(),
            sync_paused: self.sync_paused,
        }
    }
    fn scope(&self, kind: &str, session: &str) -> Result<Scope, String> {
        if session != self.epoch {
            return Err("계정이 변경되었습니다. 새 계정 저장소를 불러오세요.".into());
        }
        if matches!(
            kind,
            "track" | "playlist" | "music_favorite" | "play_history"
        ) {
            return Ok(Scope::Shared);
        }
        match &self.uid {
            Some(uid) => Ok(Scope::Account(uid.clone())),
            None => Ok(Scope::Guest),
        }
    }
    fn cloud_scope(&self, session: &str) -> Result<Scope, String> {
        if self.sync_paused {
            return Err("복원 후 동기화가 보류되어 있습니다. 데이터 저장소에서 확인하세요.".into());
        }
        let scope = self.scope("note", session)?;
        if self.uid.is_some()
            && SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| "시스템 시간 오류")?
                .as_secs()
                >= self.expires
        {
            return Err("클라우드 로그인을 갱신해야 합니다. 로컬 기록은 계속 저장됩니다.".into());
        }
        Ok(scope)
    }
}
#[tauri::command]
pub fn core_session(state: State<'_, CoreState>) -> Result<Session, String> {
    Ok(state.context.lock().map_err(|e| e.to_string())?.session())
}
#[tauri::command]
pub async fn core_authenticate(
    token: String,
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<Session, String> {
    if window.label() != "main" {
        return Err("계정 변경은 기본 창에서 진행하세요.".into());
    }
    let verified = tauri::async_runtime::spawn_blocking(move || {
        archive_firebase::verify_firebase_token(&token)
    })
    .await
    .map_err(|_| "로그인 검증 작업 실패")??;
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    if ctx.epoch != session {
        return Err("로그인 중 계정이 변경되었습니다.".into());
    }
    let changed = ctx.uid.as_deref() != Some(&verified.uid);
    if changed {
        ctx.epoch = uuid::Uuid::new_v4().to_string();
    }
    ctx.uid = Some(verified.uid);
    ctx.expires = verified.expires;
    let result = ctx.session();
    drop(ctx);
    if changed {
        crate::media::release(&app);
        let _ = app.emit("core:session", &result);
    }
    Ok(result)
}
#[tauri::command]
pub fn core_sign_out(
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<Session, String> {
    if window.label() != "main" {
        return Err("계정 변경은 기본 창에서 진행하세요.".into());
    }
    {
        let ctx = state.context.lock().map_err(|e| e.to_string())?;
        if ctx.epoch != session {
            return Err("계정이 변경되었습니다.".into());
        }
    }
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    if ctx.epoch != session {
        return Err("이미 계정이 변경되었습니다.".into());
    }
    ctx.uid = None;
    ctx.expires = 0;
    ctx.epoch = uuid::Uuid::new_v4().to_string();
    let result = ctx.session();
    drop(ctx);
    crate::media::release(&app);
    let _ = app.emit("core:session", &result);
    Ok(result)
}
#[tauri::command]
pub fn core_private_checkpoint(session: String, state: State<'_, CoreState>) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|_| "계정 상태 잠금 오류")?;
    ctx.scope("note", &session)?;
    ctx.database.private_checkpoint()
}
#[tauri::command]
pub fn core_status(session: String, state: State<'_, CoreState>) -> Result<Status, String> {
    let ctx = state.context.lock().map_err(|e| e.to_string())?;
    ctx.database.status(&ctx.scope("note", &session)?)
}
#[tauri::command]
pub fn core_list(
    kind: String,
    session: String,
    state: State<'_, CoreState>,
) -> Result<Vec<Record>, String> {
    let ctx = state.context.lock().map_err(|e| e.to_string())?;
    ctx.database.list(&ctx.scope(&kind, &session)?, &kind)
}
#[tauri::command]
pub async fn core_music_history(session:String,app:tauri::AppHandle)->Result<Value,String> {
    tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<CoreState>();
        let ctx=state.context.lock().map_err(|e|e.to_string())?;
        ctx.database.music_history_summary(&ctx.scope("play_history",&session)?)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub fn core_put(
    kind: String,
    id: String,
    data: Value,
    expected_revision: i64,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<Record, String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.scope(&kind, &session)?;
    let record = ctx
        .database
        .put(&scope, &kind, &id, data, expected_revision)?;
    drop(ctx);
    let _ = app.emit("core:changed", &kind);
    Ok(record)
}
#[tauri::command]
pub fn core_journal_conflict_copy(
    id: String,
    data: Value,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<bool, String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.scope("journal", &session)?;
    let inserted = ctx.database.put_journal_conflict_copy(&scope, &id, data)?;
    drop(ctx);
    if inserted {
        let _ = app.emit("core:changed", "journal");
    }
    Ok(inserted)
}
#[tauri::command]
pub fn core_journal_selection(
    rows: Vec<(String, i64)>,
    action: String,
    updated_at: String,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.scope("journal", &session)?;
    if (action == "trash" || action == "purge") && rows.len() >= 10 {
        ctx.database.backup(&state.backup_directory.join("before-delete"))?;
    }
    ctx.database.change_journal_selection(&scope, &rows, &action, &updated_at)?;
    drop(ctx);
    let _ = app.emit("core:changed", "journal");
    Ok(())
}
#[tauri::command]
pub fn core_journal_completion(
    was_completed: bool,
    is_completed: bool,
    has_date: bool,
    start_day: u32,
    today: u32,
) -> u8 {
    archive_features::journal_completion(was_completed, is_completed, has_date, start_day, today) as u8
}

#[tauri::command]
pub fn core_note_pin_target(total: u32, pinned: u32) -> bool {
    archive_features::note_pin_target(total, pinned)
}

#[tauri::command]
pub fn core_search_matches(texts: Vec<String>, query: String) -> Vec<usize> {
    texts.iter().enumerate().filter_map(|(index, text)| {
        archive_features::browse::matches_search(text, &query).then_some(index)
    }).collect()
}

#[tauri::command]
pub fn core_journal_csv(rows: Vec<[String; archive_features::journal_csv::COLUMN_COUNT]>) -> String {
    archive_features::journal_csv::export(rows.iter().map(|row| row.each_ref().map(String::as_str)))
}

#[tauri::command]
pub fn core_journal_statistics(
    rows: Vec<(u32, i32, f64, bool)>,
    year: u32,
    kinds: usize,
) -> Result<(Vec<u32>, Option<f64>), String> {
    if kinds > 128 { return Err("감상 분류 개수가 올바르지 않습니다.".into()); }
    let rows: Vec<_> = rows.into_iter().map(|(day, kind, rating, completed)| {
        archive_features::browse::StatRow { day, kind, rating, completed }
    }).collect();
    let mut counts = vec![0; 12 + kinds];
    let average = archive_features::browse::journal_statistics(&rows, year, &mut counts);
    Ok((counts, average))
}

#[tauri::command]
pub fn core_patch(
    kind: String,
    id: String,
    changes: Value,
    expected: Value,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<Record, String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.scope(&kind, &session)?;
    let record = ctx.database.patch(&scope, &kind, &id, changes, expected)?;
    drop(ctx);
    let _ = app.emit("core:changed", &kind);
    Ok(record)
}
#[tauri::command]
pub fn core_remove(
    kind: String,
    id: String,
    expected_revision: i64,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.scope(&kind, &session)?;
    if kind == "note" {
        ctx.database.purge_note(&scope, &id, expected_revision)?;
    } else {
        ctx.database.remove(&scope, &kind, &id, expected_revision)?;
    }
    drop(ctx);
    let _ = app.emit("core:changed", &kind);
    Ok(())
}
#[tauri::command]
pub async fn core_backup(session: String, app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<CoreState>();

        let ctx = state.context.lock().map_err(|e| e.to_string())?;
        ctx.scope("note", &session)?;
        Ok(ctx
            .database
            .backup(&state.backup_directory.join("manual"))?
            .to_string_lossy()
            .into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn core_sync_quarantine(entries: Option<Value>, session: String, state: State<'_, CoreState>) -> Result<Value,String> {
    let mut ctx = state.context.lock().map_err(|e|e.to_string())?;
    let scope = ctx.cloud_scope(&session)?;
    ctx.database.sync_quarantine(&scope, entries.as_ref())
}
#[tauri::command]
pub fn core_sync_pending(
    session: String,
    state: State<'_, CoreState>,
) -> Result<Vec<SyncRecord>, String> {
    let ctx = state.context.lock().map_err(|e| e.to_string())?;
    ctx.database.pending(&ctx.cloud_scope(&session)?)
}
#[tauri::command]
pub fn core_sync_remember_write(
    item: SyncRecord,
    session: String,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.cloud_scope(&session)?;
    ctx.database.remember_sync_write(&scope, &item)
}
#[tauri::command]
pub fn core_sync_ack(
    item: SyncRecord,
    session: String,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.cloud_scope(&session)?;
    ctx.database.acknowledge(&scope, &item)
}
#[tauri::command]
pub fn core_sync_receive(
    item: SyncRecord,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.cloud_scope(&session)?;
    ctx.database.receive(&scope, &item)?;
    drop(ctx);
    let _ = app.emit("core:changed", &item.kind);
    Ok(())
}
#[tauri::command]
pub fn core_sync_conflicts(
    session: String,
    state: State<'_, CoreState>,
) -> Result<Vec<Value>, String> {
    let ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope=ctx.scope("note", &session)?;
    ctx.database.conflicts(&scope)?.into_iter().map(|item| {
        let local=ctx.database.sync_local_baseline(&scope,&item.kind,&item.id)?;
        let mut value=serde_json::to_value(item).map_err(|e|e.to_string())?;
        value["local"]=local;
        Ok(value)
    }).collect()
}
#[tauri::command]
pub fn core_sync_resolve(
    kind: String,
    id: String,
    use_remote: bool,
    expected_remote: Value,
    expected_local: Value,
    session: String,
    app: tauri::AppHandle,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    let scope = ctx.scope("note", &session)?;
    ctx.database.resolve_compared_preserving(&scope, &kind, &id, use_remote,
        &expected_remote, &expected_local, &state.backup_directory.join("conflicts"))?;
    drop(ctx);
    let _ = app.emit("core:changed", &kind);
    Ok(())
}
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let directory = app.path().app_data_dir()?;
    std::fs::create_dir_all(&directory)?;
    // Fresh application DB only. Do not inspect or import the earlier prototype DB.
    let database =
        Database::open(&directory.join("archive-v2.sqlite3")).map_err(std::io::Error::other)?;
    app.manage(CoreState {
        context: Mutex::new(Context {
            database,
            uid: None,
            epoch: uuid::Uuid::new_v4().to_string(),
            expires: 0,
            sync_paused: directory.join("restore-sync-paused").exists(),
        }),
        backup_directory: directory.join("backups"),
        backup_error: Mutex::new(None),
    });
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let mut saved_revision = -1;
        let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1800);
        loop {
            std::thread::sleep(std::time::Duration::from_secs(60));
            if crate::low_power::asleep(&handle) {continue;}
            let state = handle.state::<CoreState>();
            if let Ok(ctx) = state.context.lock() {
                let result = (|| -> Result<(), String> {
                    let revision = ctx.database.status(&Scope::Guest)?.revision;
                    if revision == 0
                        || revision == saved_revision
                        || last.elapsed().as_secs() < 1800
                    {
                        return Ok(());
                    }
                    let folder = state.backup_directory.join("automatic");
                    let fresh = ctx.database.backup(&folder)?;
                    if std::fs::metadata(&fresh).map_err(|e| e.to_string())?.len()
                        > 256 * 1024 * 1024
                    {
                        let _ = std::fs::remove_file(fresh);
                        return Err(
                            "자동 백업 한 사본이 256MB를 넘었습니다. 수동 백업을 사용하세요."
                                .into(),
                        );
                    }
                    let mut files = backup_entries(&folder)?;
                    let mut size: u64 = files.iter().map(|f| f.bytes).sum();
                    // Keep recent snapshots, then daily, weekly and 30-day restore points.
                    let newest = files.last().map(|v| v.created).unwrap_or(0);
                    let mut slots = std::collections::HashSet::new();
                    for i in (0..files.len().saturating_sub(2)).rev() {
                        let age = newest.saturating_sub(files[i].created) / 86400;
                        let slot = match age {
                            0..=6 => Some((0, age)),
                            7..=34 => Some((1, (age-7)/7)),
                            35..=214 => Some((2, (age-35)/30)),
                            _ => None,
                        };
                        if slot.map(|s| slots.insert(s)).unwrap_or(false) { continue; }
                        if folder.join(&files[i].id) == fresh { continue; }
                        let old=files.remove(i);
                        std::fs::remove_file(folder.join(&old.id)).map_err(|e| e.to_string())?;
                        size -= old.bytes;
                    }
                    while files.len() > 1 && size > 256 * 1024 * 1024 {
                        let index = if folder.join(&files[0].id) == fresh {1} else {0};
                        let old = files.remove(index);
                        std::fs::remove_file(folder.join(&old.id)).map_err(|e| e.to_string())?;
                        size -= old.bytes;
                    }
                    saved_revision = revision;
                    last = std::time::Instant::now();
                    Ok(())
                })();
                let error = result.err();
                if let Ok(mut value) = state.backup_error.lock() {
                    *value = error.clone();
                }
                let _ = handle.emit("core:backup", error);
            };
        }
    });
    Ok(())
}

#[tauri::command]
pub fn core_draft(
    kind: String,
    operations: Option<Value>,
    session: String,
    window: tauri::Window,
    state: State<'_, CoreState>,
) -> Result<Value, String> {
    let ctx = state.context.lock().map_err(|e| e.to_string())?;
    draft_for_window(&state, &ctx, window.label(), &kind, &session, operations)
}

#[derive(Serialize)]
pub struct StartupCollection {
    records: Vec<Record>,
    draft: Value,
}

// Hold the same session lock across all six collections. No other window
// can switch accounts or commit half of an edit while we read the snapshot.
#[tauri::command]
pub async fn core_read_workspace(
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
) -> Result<std::collections::BTreeMap<String, StartupCollection>, String> {
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<CoreState>();
        let ctx = state.context.lock().map_err(|e| e.to_string())?;
        let mut workspace = std::collections::BTreeMap::new();
        for &kind in WORKSPACE_KINDS {
            let scope = ctx.scope(kind, &session)?;
            let records = ctx.database.list(&scope, kind)
                .map_err(|error| format!("{kind}: {error}"))?;
            let draft = draft_for_window(&state, &ctx, &label, kind, &session, None)
                .map_err(|error| format!("{kind}: {error}"))?;
            workspace.insert(kind.to_owned(), StartupCollection { records, draft });
        }
        Ok::<_, String>(workspace)
    }).await.map_err(|error| error.to_string())?
}

const WORKSPACE_KINDS: &[&str] = &[
    "note", "event", "journal", "bookmark", "note_folder", "note_settings",
];

fn draft_for_window(
    state: &CoreState, ctx: &Context, label: &str, kind: &str,
    session: &str, operations: Option<Value>,
) -> Result<Value, String> {
    ctx.scope(kind, session)?;
    if !WORKSPACE_KINDS.contains(&kind) {
        return Err("복구 종류 오류".into());
    }
    let owner = ctx
        .uid
        .as_ref()
        .map(|u| format!("account:{u}"))
        .unwrap_or("guest".into());
    let hex = |s: &str| {
        s.as_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    };
    let path = state
        .backup_directory
        .join("drafts")
        .join(hex(&owner))
        .join(format!("{}-{}.bin", hex(label), kind));
    if let Some(value) = operations {
        if !value.is_array() {
            return Err("복구 형식 오류".into());
        }
        archive_session::recovery_write(
            &path,
            &serde_json::to_vec(&value).map_err(|e| e.to_string())?,
        )?;
        Ok(Value::Null)
    } else {
        match archive_session::recovery_read(&path)? {
            Some(bytes) => serde_json::from_slice(&bytes).map_err(|_| "복구 파일 형식 오류".into()),
            None => Ok(serde_json::json!([])),
        }
    }
}

#[derive(Serialize)]
pub struct BackupEntry {
    id: String,
    bytes: u64,
    created: u64,
}
pub(super) fn backup_entries(folder: &std::path::Path) -> Result<Vec<BackupEntry>, String> {
    if !folder.exists() {
        return Ok(vec![]);
    }
    let mut result = vec![];
    for item in std::fs::read_dir(folder).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let id = item.file_name().to_string_lossy().to_string();
        if !id.starts_with("archive-")
            || !id.ends_with(".sqlite3")
            || item.file_type().map_err(|e| e.to_string())?.is_symlink()
        {
            continue;
        }
        let meta = item.metadata().map_err(|e| e.to_string())?;
        if meta.is_file() {
            result.push(BackupEntry {
                id,
                bytes: meta.len(),
                created: meta
                    .modified()
                    .map_err(|e| e.to_string())?
                    .duration_since(UNIX_EPOCH)
                    .map_err(|e| e.to_string())?
                    .as_secs(),
            });
        }
    }
    result.sort_by_key(|v| v.created);
    Ok(result)
}
#[tauri::command]
pub fn core_backups(session: String, state: State<'_, CoreState>) -> Result<Value, String> {
    let ctx = state.context.lock().map_err(|e| e.to_string())?;
    ctx.scope("note", &session)?;
    let mut entries = vec![];
    for folder in ["automatic", "manual", "before-restore", "conflicts", "before-delete"] {
        for item in backup_entries(&state.backup_directory.join(folder))? {
            entries.push(serde_json::json!({"id":format!("{folder}/{}",item.id),"bytes":item.bytes,"created":item.created,"category":folder}));
        }
    }
    Ok(
        serde_json::json!({"items":entries,"paused":ctx.sync_paused,"error":state.backup_error.lock().map_err(|e|e.to_string())?.clone()}),
    )
}
#[tauri::command]
pub async fn core_restore(
    id: String,
    session: String,
    window: tauri::Window,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<CoreState>();

        if window.label() != "main" {
            return Err("복원은 기본 창에서 진행하세요.".into());
        }
        if app.webview_windows().len() > 1 {
            return Err("다른 메모·브라우저 창을 닫은 뒤 복원하세요.".into());
        }
        let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
        ctx.scope("note", &session)?;
        let (folder, name) = id.split_once('/').ok_or("백업 ID 오류")?;
        if !["automatic", "manual", "before-restore", "conflicts", "before-delete"].contains(&folder)
            || name.contains(['/', '\\'])
            || !name.starts_with("archive-")
            || !name.ends_with(".sqlite3")
        {
            return Err("백업 ID 오류".into());
        }
        let path = state.backup_directory.join(folder).join(name);
        if std::fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("백업 경로 오류".into());
        }
        ctx.database
            .backup(&state.backup_directory.join("before-restore"))?;
        {
            use std::io::Write;
            let mut marker = std::fs::File::create(
                state
                    .backup_directory
                    .parent()
                    .ok_or("저장 경로 오류")?
                    .join("restore-sync-paused"),
            )
            .map_err(|e| e.to_string())?;
            marker.write_all(b"paused").map_err(|e| e.to_string())?;
            marker.sync_all().map_err(|e| e.to_string())?;
        }
        ctx.sync_paused = true;
        ctx.database.restore_snapshot(&path)?;
        ctx.epoch = uuid::Uuid::new_v4().to_string();
        let _ = app.emit("core:session", ctx.session());
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn core_resume_sync(
    session: String,
    window: tauri::Window,
    state: State<'_, CoreState>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("동기화 허용은 기본 창에서 진행하세요.".into());
    }
    let mut ctx = state.context.lock().map_err(|e| e.to_string())?;
    ctx.scope("note", &session)?;
    let path = state
        .backup_directory
        .parent()
        .ok_or("저장 경로 오류")?
        .join("restore-sync-paused");
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    ctx.sync_paused = false;
    Ok(())
}

// Extract only an existing, unlocked note in the currently selected scope.
#[tauri::command]
pub async fn core_note_versions(app:tauri::AppHandle,session:String,id:String)->Result<Vec<Value>,String>{
    tauri::async_runtime::spawn_blocking(move||->Result<Vec<Value>,String>{
        let state=app.state::<CoreState>();
        let visible=||->Result<String,String>{
            let ctx=state.context.lock().map_err(|e|e.to_string())?;
            let scope=ctx.scope("note",&session)?;
            let record=ctx.database.get_record(&scope,"note",&id)?.ok_or("메모를 찾을 수 없습니다.")?;
            if !record.data["locked"].is_null()||record.data["deleted"].as_bool()==Some(true){return Err("잠금 또는 삭제된 메모입니다.".into())}
            match scope{Scope::Account(uid)=>Ok(format!("account:{uid}")),Scope::Guest=>Ok("guest".into()),_=>Err("계정 확인 실패".into())}
        };
        let scope=visible()?;
        let mut candidates=vec![];
        for category in ["automatic","manual","before-restore","before-delete","conflicts"]{
            let folder=state.backup_directory.join(category);
            for b in backup_entries(&folder)?{candidates.push((b.created,folder.join(b.id)))}
        }
        candidates.sort_by_key(|x|std::cmp::Reverse(x.0));
        let mut result=Vec::new();
        let mut seen=std::collections::HashSet::new();
        let mut budget=5_000_000usize;
        for (created,path) in candidates.into_iter().take(40){
            let Ok(conn)=rusqlite::Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY) else{continue};
            let Ok(raw)=conn.query_row("SELECT data FROM records WHERE scope=?1 AND kind='note' AND id=?2 AND tombstone=0 AND length(data)<=700000",rusqlite::params![&scope,&id],|r|r.get::<_,String>(0)) else{continue};
            let Ok(note)=serde_json::from_str::<Value>(&raw) else{continue};
            if !note["locked"].is_null()||note["id"].as_str()!=Some(id.as_str())||raw.len()>budget{continue}
            let length=raw.len();
            if !seen.insert(raw){continue}
            result.push(serde_json::json!({"created":created,"note":note}));
            budget-=length;
            if result.len()>=12{break}
        }
        if visible()?!=scope{return Err("계정이 변경되었습니다.".into())}
        Ok(result)
    }).await.map_err(|e|e.to_string())?
}
