use archive_features::{
    incoming_decision, trash_transition, IncomingDecision, TrashAction, TrashState, UploadEvidence,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

/// Public desktop storage API identity (independent of the database schema version).
pub const DESKTOP_STORAGE_API_VERSION: u32 = 2;
pub const DESKTOP_STORAGE_SOURCE: &str = env!("CARGO_MANIFEST_DIR");

pub type Result<T> = std::result::Result<T, String>;
const SCHEMA: &str = include_str!("schema.sql");
const MUSIC_HISTORY_CANONICAL:&str = "json_type(data,'$.trackId')='text' AND length(json_extract(data,'$.trackId'))>0 AND json_type(data,'$.playedAt')='text' AND length(json_extract(data,'$.playedAt'))=24 AND json_extract(data,'$.playedAt') GLOB '????-??-??T??:??:??.???Z' AND julianday(json_extract(data,'$.playedAt')) IS NOT NULL";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Scope {
    Guest,
    Account(String),
    Shared,
}
impl Scope {
    fn key(&self) -> Result<String> {
        match self {
            Self::Guest => Ok("guest".into()),
            Self::Shared => Ok("shared".into()),
            Self::Account(uid) if !uid.is_empty() && uid.len() <= 128 => {
                Ok(format!("account:{uid}"))
            }
            _ => Err("계정 식별자가 올바르지 않습니다.".into()),
        }
    }
}
fn validate_kind(scope: &Scope, kind: &str) -> Result<()> {
    let shared = matches!(
        kind,
        "track" | "playlist" | "music_favorite" | "play_history"
    );
    let private = matches!(
        kind,
        "note" | "event" | "journal" | "bookmark" | "note_folder" | "note_settings"
    );
    if (matches!(scope, Scope::Shared) && shared) || (!matches!(scope, Scope::Shared) && private) {
        Ok(())
    } else {
        Err("데이터 종류와 저장 영역이 일치하지 않습니다.".into())
    }
}
fn validate_data(id: &str, data: &Value) -> Result<()> {
    if id.is_empty()
        || id.len() > 256
        || !data.is_object()
        || data.get("id").and_then(Value::as_str) != Some(id)
    {
        return Err("레코드 식별자와 내용이 올바르지 않습니다.".into());
    }
    if data.to_string().len() > 8 * 1024 * 1024 {
        return Err("레코드는 8MB 이하여야 합니다.".into());
    }
    Ok(())
}
fn trash_state(data: &Value) -> TrashState {
    if data["deleted"].as_bool() == Some(true) {
        TrashState::Trashed
    } else {
        TrashState::Active
    }
}
fn sql<T>(r: rusqlite::Result<T>) -> Result<T> {
    r.map_err(|e| e.to_string())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Record {
    pub id: String,
    pub data: Value,
    pub revision: i64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub schema_version: i64,
    pub revision: i64,
    pub private_records: i64,
    pub music_records: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRecord {
    pub kind: String,
    pub id: String,
    pub data: Value,
    pub revision: i64,
    pub base_version: String,
    pub version: String,
    pub deleted: bool,
}
// Advancing the baseline invalidates writes against the old base and late listener events.
fn retire_cloud_version(
    tx: &rusqlite::Transaction<'_>,
    scope: &str,
    kind: &str,
    id: &str,
    previous: &str,
    next: &str,
) -> Result<()> {
    if previous == next {
        return Ok(());
    }
    sql(tx.execute(
        "INSERT OR REPLACE INTO sync_retired_versions(scope,kind,id,version)
         SELECT scope,kind,id,version FROM sync_inflight
         WHERE scope=?1 AND kind=?2 AND id=?3 AND base_version=?4 AND version<>?5
         AND version<>(SELECT local_version FROM records WHERE scope=?1 AND kind=?2 AND id=?3)
         ORDER BY position",
        params![scope, kind, id, previous, next],
    ))?;
    sql(tx.execute(
        "DELETE FROM sync_inflight WHERE scope=?1 AND kind=?2 AND id=?3 AND base_version=?4",
        params![scope, kind, id, previous],
    ))?;
    if !previous.is_empty() {
        sql(tx.execute(
            "INSERT OR REPLACE INTO sync_retired_versions(scope,kind,id,version) VALUES (?1,?2,?3,?4)",
            params![scope, kind, id, previous],
        ))?;
    }
    sql(tx.execute(
        "DELETE FROM sync_retired_versions WHERE scope=?1 AND kind=?2 AND id=?3 AND position IN (
            SELECT position FROM sync_retired_versions WHERE scope=?1 AND kind=?2 AND id=?3
            ORDER BY position DESC LIMIT -1 OFFSET 64
        )",
        params![scope, kind, id],
    ))?;
    Ok(())
}

pub struct Database {
    conn: Connection,
}
impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = sql(Connection::open(path))?;
        sql(conn.busy_timeout(Duration::from_secs(5)))?;
        let version: i64 = sql(conn.query_row("PRAGMA user_version", [], |r| r.get(0)))?;
        if version == 0 {
            let tables: i64 = sql(conn.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'", [], |r| r.get(0)))?;
            if tables != 0 {
                return Err("버전이 없는 기존 DB는 지원하지 않습니다.".into());
            }
            sql(conn.execute_batch(SCHEMA))?;
        } else if version != 2 {
            return Err("지원하지 않는 DB 버전입니다. 자동 마이그레이션을 하지 않습니다.".into());
        }
        sql(conn.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;",
        ))?;
        sql(conn.execute_batch("CREATE INDEX IF NOT EXISTS music_external_lookup ON records(json_extract(data,'$.externalFile.folderId'),json_extract(data,'$.externalFile.relativePath')) WHERE scope='shared' AND kind='track' AND tombstone=0"))?;
        sql(conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sync_retired_versions(
                position INTEGER PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL,
                id TEXT NOT NULL, version TEXT NOT NULL, UNIQUE(scope,kind,id,version)
            );
            CREATE TABLE IF NOT EXISTS sync_inflight(
                position INTEGER PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL,
                id TEXT NOT NULL, version TEXT NOT NULL, base_version TEXT NOT NULL,
                payload TEXT NOT NULL, deleted INTEGER NOT NULL, UNIQUE(scope,kind,id,version)
            )",
        ))?;
        Ok(Self { conn })
    }
    pub fn sync_quarantine(&mut self, scope: &Scope, entries: Option<&Value>) -> Result<Value> {
        if !matches!(scope, Scope::Account(_)) { return Err("계정 저장소가 필요합니다.".into()); }
        let key = scope.key()?;
        sql(self.conn.execute_batch("CREATE TABLE IF NOT EXISTS sync_receive(scope TEXT NOT NULL, id TEXT NOT NULL, raw TEXT NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(scope,id,raw));"))?;
        if let Some(entries) = entries {
            let values = entries.as_object().ok_or("수신 보류 형식 오류")?;
            let tx = sql(self.conn.transaction())?;
            sql(tx.execute("UPDATE sync_receive SET active=0 WHERE scope=?1", [&key]))?;
            for (id,raw) in values {
                let data = raw.to_string();
                if id.len()>1500 || data.len()>2*1024*1024 { return Err("수신 보류 한도 오류".into()); }
                sql(tx.execute("INSERT INTO sync_receive(scope,id,raw,active) VALUES(?1,?2,?3,1) ON CONFLICT(scope,id,raw) DO UPDATE SET active=1",params![key,id,data]))?;
            }
            sql(tx.commit())?;
        }
        let mut stmt = sql(self.conn.prepare("SELECT id,raw FROM sync_receive WHERE scope=?1 AND active=1"))?;
        let rows = sql(stmt.query_map([key], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?))))?;
        let mut result = serde_json::Map::new();
        for row in rows {
            let (id,raw) = sql(row)?;
            result.insert(id,serde_json::from_str(&raw).map_err(|e|e.to_string())?);
        }
        Ok(Value::Object(result))
    }
    pub fn status(&self, scope: &Scope) -> Result<Status> {
        if matches!(scope, Scope::Shared) {
            return Err("개인 영역을 지정해야 합니다.".into());
        }
        Ok(Status {
            schema_version: 2,
            revision: self.revision()?,
            private_records: sql(self.conn.query_row(
                "SELECT count(*) FROM records WHERE scope=?1",
                [scope.key()?],
                |r| r.get(0),
            ))?,
            music_records: sql(self.conn.query_row(
                "SELECT count(*) FROM records WHERE scope='shared'",
                [],
                |r| r.get(0),
            ))?,
        })
    }
    fn revision(&self) -> Result<i64> {
        sql(self
            .conn
            .query_row("SELECT revision FROM state WHERE id=1", [], |r| r.get(0)))
    }
    pub fn music_external_exists(&self,folder:&str,relative:&str)->Result<bool>{sql(self.conn.query_row("SELECT EXISTS(SELECT 1 FROM records WHERE scope='shared' AND kind='track' AND tombstone=0 AND json_extract(data,'$.removedAt') IS NULL AND json_extract(data,'$.externalFile.folderId')=?1 AND json_extract(data,'$.externalFile.relativePath')=?2)",params![folder,relative],|r|r.get(0)))}
    pub fn list(&self, scope: &Scope, kind: &str) -> Result<Vec<Record>> {
        validate_kind(scope, kind)?;
        let mut stmt = sql(self.conn.prepare(
            "SELECT id,data,revision FROM records WHERE scope=?1 AND kind=?2 AND tombstone=0 ORDER BY id",
        ))?;
        let rows = sql(stmt.query_map(params![scope.key()?, kind], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        }))?;
        let mut result = Vec::new();
        for row in rows {
            let (id, data, revision) = sql(row)?;
            result.push(Record {
                id,
                data: serde_json::from_str(&data).map_err(|e| e.to_string())?,
                revision,
            });
        }
        Ok(result)
    }
    /// Read-only projection: retain raw history and return one aggregate per track.
    pub fn music_history_summary(&self,scope:&Scope)->Result<Value> {
        validate_kind(scope,"play_history")?;
        let transaction=sql(self.conn.unchecked_transaction())?;
        let canonical=MUSIC_HISTORY_CANONICAL;
        let query=format!("SELECT json_extract(data,'$.trackId'),MIN(COUNT(*),100000000),MAX(json_extract(data,'$.playedAt')) FROM records WHERE scope=?1 AND kind='play_history' AND tombstone=0 AND ({canonical}) GROUP BY json_extract(data,'$.trackId')");
        let mut statement=sql(self.conn.prepare(&query))?;
        let rows=sql(statement.query_map(params![scope.key()?],|row|Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?,row.get::<_,String>(2)?))))?;
        let mut statistics=serde_json::Map::new();
        for row in rows {let (id,count,last)=sql(row)?;statistics.insert(id,serde_json::json!({"count":count,"lastPlayed":last}));}
        // Noncanonical older timestamps are interpreted by the existing JS parser, not dropped.
        let query=format!("SELECT id,data,revision FROM records WHERE scope=?1 AND kind='play_history' AND tombstone=0 AND NOT COALESCE(({canonical}),0) ORDER BY id");
        let mut statement=sql(self.conn.prepare(&query))?;
        let rows=sql(statement.query_map(params![scope.key()?],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?,row.get::<_,i64>(2)?))))?;
        let mut legacy=Vec::new();
        for row in rows {let (id,data,revision)=sql(row)?;legacy.push(Record{id,data:serde_json::from_str(&data).map_err(|e|e.to_string())?,revision});}
        let result=serde_json::json!({"statistics":statistics,"legacy":legacy,"record":self.get_record(scope,"play_history","player-state-v1")?});
        sql(transaction.commit())?;Ok(result)
    }
    pub fn private_checkpoint(&mut self) -> Result<()> {
        let (busy, _, _): (i64, i64, i64) =
            sql(self
                .conn
                .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                }))?;
        if busy != 0 {
            return Err("다른 저장 작업이 진행 중입니다. 잠금 후 앱을 다시 실행해 주세요.".into());
        }
        sql(self
            .conn
            .execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);"))
    }
    pub fn put(
        &mut self,
        scope: &Scope,
        kind: &str,
        id: &str,
        data: Value,
        expected_revision: i64,
    ) -> Result<Record> {
        self.put_record(scope, kind, id, data, expected_revision, false)?
            .ok_or_else(|| "레코드를 저장하지 못했습니다.".into())
    }
    pub fn put_journal_conflict_copy(&mut self, scope: &Scope, id: &str, data: Value) -> Result<bool> {
        let version = id.strip_prefix("journal-copy-")
            .and_then(|value| Uuid::parse_str(value).ok());
        if !matches!(scope, Scope::Account(_))
            || !version.is_some_and(|version| id == format!("journal-copy-{version}"))
        {
            return Err("감상기록 사본의 계정이나 식별자가 올바르지 않습니다.".into());
        }
        Ok(self.put_record(scope, "journal", id, data, 0, true)?.is_some())
    }
    fn put_record(
        &mut self,
        scope: &Scope,
        kind: &str,
        id: &str,
        data: Value,
        expected_revision: i64,
        skip_existing: bool,
    ) -> Result<Option<Record>> {
        validate_kind(scope, kind)?;
        validate_data(id, &data)?;
        if expected_revision < 0 {
            return Err("수정 버전이 올바르지 않습니다.".into());
        }
        let key = scope.key()?;
        let tx = sql(self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        let existing: Option<i64> = sql(tx
            .query_row(
                "SELECT revision FROM records WHERE scope=?1 AND kind=?2 AND id=?3",
                params![key, kind, id],
                |r| r.get(0),
            )
            .optional())?;
        // Even a purged copy has a row, so retrying cannot revive it.
        if skip_existing && existing.is_some() {
            return Ok(None);
        }
        if existing.unwrap_or(0) != expected_revision {
            return Err("다른 창에서 수정되었습니다. 다시 불러온 후 저장하세요.".into());
        }
        // Use a global monotonically increasing revision to prevent delete/recreate ABA conflicts.
        sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
        let revision =
            sql(tx.query_row("SELECT revision FROM state WHERE id=1", [], |r| r.get(0)))?;
        sql(tx.execute("INSERT INTO records(scope,kind,id,data,revision,local_version,dirty) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(scope,kind,id) DO UPDATE SET data=excluded.data,revision=excluded.revision,local_version=excluded.local_version,dirty=excluded.dirty,tombstone=0", params![key,kind,id,data.to_string(),revision,Uuid::new_v4().to_string(),matches!(scope,Scope::Account(_))]))?;
        sql(tx.commit())?;
        Ok(Some(Record {
            id: id.into(),
            data,
            revision,
        }))
    }
    /// Explicit bundled journal seed: atomic, insert-only, retains edits and tombstones.
    pub fn add_initial_journals(&mut self, scope: &Scope, set: &str, entries: &[(Value, String)]) -> Result<usize> {
        if !matches!(scope, Scope::Account(_)) { return Err("동기화할 계정으로 먼저 로그인하세요.".into()); }
        let key = scope.key()?;
        let mut ids = std::collections::HashSet::new();
        for (data, version) in entries {
            let id = data["id"].as_str().ok_or("초기 기록 ID 오류")?;
            validate_data(id, data)?;
            if !ids.insert(id) || Uuid::parse_str(version).is_err() { return Err("초기 기록 중복·버전 오류".into()); }
        }
        let tx = sql(self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        sql(tx.execute_batch("CREATE TABLE IF NOT EXISTS journal_initial_sets(scope TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(scope,name));"))?;
        let done: bool = sql(tx.query_row("SELECT EXISTS(SELECT 1 FROM journal_initial_sets WHERE scope=?1 AND name=?2)", params![key,set], |r| r.get(0)))?;
        if done { return Ok(0); }
        let mut count = 0;
        for (data, version) in entries {
            let id = data["id"].as_str().ok_or("초기 기록 ID 오류")?;
            let exists: bool = sql(tx.query_row("SELECT EXISTS(SELECT 1 FROM records WHERE scope=?1 AND kind='journal' AND id=?2)", params![key,id], |r| r.get(0)))?;
            if exists { continue; }
            sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
            sql(tx.execute("INSERT INTO records(scope,kind,id,data,revision,local_version,dirty) VALUES(?1,'journal',?2,?3,(SELECT revision FROM state WHERE id=1),?4,1)", params![key,id,data.to_string(),version]))?;
            count += 1;
        }
        sql(tx.execute("INSERT INTO journal_initial_sets(scope,name) VALUES(?1,?2)", params![key,set]))?;
        sql(tx.commit())?;
        Ok(count)
    }
    pub fn remove(
        &mut self,
        scope: &Scope,
        kind: &str,
        id: &str,
        expected_revision: i64,
    ) -> Result<()> {
        validate_kind(scope, kind)?;
        let tx = sql(self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        let changed = if matches!(scope, Scope::Account(_)) {
            sql(tx.execute("UPDATE records SET tombstone=1,dirty=1,local_version=?5,revision=(SELECT revision+1 FROM state WHERE id=1) WHERE scope=?1 AND kind=?2 AND id=?3 AND revision=?4",params![scope.key()?,kind,id,expected_revision,Uuid::new_v4().to_string()]))?
        } else {
            sql(tx.execute(
                "DELETE FROM records WHERE scope=?1 AND kind=?2 AND id=?3 AND revision=?4",
                params![scope.key()?, kind, id, expected_revision],
            ))?
        };
        if changed != 1 {
            return Err("삭제 대상이 바뀌었습니다. 다시 불러오세요.".into());
        }
        sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
        sql(tx.commit())
    }
    pub fn patch(
        &mut self,
        scope: &Scope,
        kind: &str,
        id: &str,
        changes: Value,
        expected: Value,
    ) -> Result<Record> {
        let current = self
            .list(scope, kind)?
            .into_iter()
            .find(|r| r.id == id)
            .ok_or("기록이 삭제되었거나 없습니다.")?;
        let mut data = current.data.clone();
        let fields = changes.as_object().ok_or("수정 내용 형식 오류")?;
        let base = expected.as_object().ok_or("수정 기준 형식 오류")?;
        for (key, value) in fields {
            if matches!(
                key.as_str(),
                "id" | "__proto__" | "constructor" | "prototype"
            ) {
                return Err("기록 ID는 변경할 수 없습니다.".into());
            }
            if key != "updatedAt"
                && data.get(key).unwrap_or(&Value::Null) != base.get(key).unwrap_or(&Value::Null)
                && data.get(key) != Some(value)
            {
                return Err(
                    "다른 창에서 같은 항목을 수정했습니다. 미저장 내용을 확인하세요.".into(),
                );
            }
            if key == "deleted" && matches!(kind, "note" | "journal") {
                if let Some(trashed) = value.as_bool() {
                    let before = trash_state(&data);
                    let target = if trashed { TrashState::Trashed } else { TrashState::Active };
                    if before != target {
                        let action = if trashed { TrashAction::Trash } else { TrashAction::Restore };
                        let next = trash_transition(before, action)
                            .ok_or("휴지통 상태가 바뀌었습니다. 다시 확인해 주세요.")?;
                        data[key] = Value::Bool(next == TrashState::Trashed);
                        continue;
                    }
                }
            }
            if value.is_null() {
                data.as_object_mut().unwrap().remove(key);
            } else {
                data[key] = value.clone();
            }
        }
        self.put(scope, kind, id, data, current.revision)
    }
    pub fn change_journal_selection(
        &mut self,
        scope: &Scope,
        rows: &[(String, i64)],
        action: &str,
        updated_at: &str,
    ) -> Result<()> {
        let action = match action {
            "trash" => TrashAction::Trash,
            "restore" => TrashAction::Restore,
            "purge" => TrashAction::Purge,
            _ => return Err("감상기록 작업이 올바르지 않습니다.".into()),
        };
        self.change_trash_selection(scope, "journal", rows, action, updated_at)
    }
    pub fn purge_note(&mut self, scope: &Scope, id: &str, revision: i64) -> Result<()> {
        self.change_trash_selection(scope, "note", &[(id.to_owned(), revision)], TrashAction::Purge, "")
    }
    fn change_trash_selection(
        &mut self,
        scope: &Scope,
        kind: &str,
        rows: &[(String, i64)],
        action: TrashAction,
        updated_at: &str,
    ) -> Result<()> {
        validate_kind(scope, kind)?;
        if rows.is_empty() {
            return Err("선택한 기록이 없습니다.".into());
        }
        let key = scope.key()?;
        let account = matches!(scope, Scope::Account(_));
        let tx = sql(self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        {
            let mut select = sql(tx.prepare(
                "SELECT data FROM records WHERE scope=?1 AND kind=?2 AND id=?3 AND revision=?4 AND tombstone=0",
            ))?;
            let mut update = sql(tx.prepare(
                "UPDATE records SET data=?4,tombstone=?5,dirty=?6,local_version=?7,
                 revision=(SELECT revision FROM state WHERE id=1)
                 WHERE scope=?1 AND kind=?2 AND id=?3",
            ))?;
            let mut remove = sql(tx.prepare("DELETE FROM records WHERE scope=?1 AND kind=?2 AND id=?3"))?;
            for (id, revision) in rows {
                let raw: String = sql(select.query_row(params![key, kind, id, revision], |row| row.get(0)).optional())?
                    .ok_or("선택한 기록이 변경되었습니다. 목록을 새로 확인해 주세요.")?;
                let mut data: Value = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
                validate_data(id, &data)?;
                let next = trash_transition(trash_state(&data), action)
                    .ok_or("선택한 기록의 휴지통 상태가 바뀌었습니다. 다시 확인해 주세요.")?;
                let purge = next == TrashState::Purged;
                sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
                if purge && !account {
                    sql(remove.execute(params![key, kind, id]))?;
                } else {
                    if !purge {
                        data["deleted"] = Value::Bool(next == TrashState::Trashed);
                        data["updatedAt"] = Value::String(updated_at.to_string());
                        validate_data(id, &data)?;
                    }
                    sql(update.execute(params![key, kind, id, data.to_string(), purge, account, Uuid::new_v4().to_string()]))?;
                }
            }
        }
        sql(tx.commit())
    }
    pub fn pending(&self, scope: &Scope) -> Result<Vec<SyncRecord>> {
        if !matches!(scope, Scope::Account(_)) {
            return Ok(Vec::new());
        }
        let mut statement=sql(self.conn.prepare("SELECT kind,id,data,revision,cloud_version,local_version,tombstone FROM records WHERE scope=?1 AND dirty=1 AND conflict IS NULL AND (kind!='note_settings' OR id='notes-preferences') ORDER BY revision"))?;
        let rows = sql(statement.query_map([scope.key()?], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, bool>(6)?,
            ))
        }))?;
        rows.map(|r| {
            let (kind, id, data, revision, base_version, version, deleted) = sql(r)?;
            Ok(SyncRecord {
                kind,
                id,
                data: serde_json::from_str(&data).map_err(|e| e.to_string())?,
                revision,
                base_version,
                version,
                deleted,
            })
        })
        .collect()
    }
    pub fn remember_sync_write(&mut self, scope: &Scope, item: &SyncRecord) -> Result<()> {
        if !matches!(scope, Scope::Account(_)) {
            return Err("로그인 계정이 필요합니다.".into());
        }
        validate_kind(scope, &item.kind)?;
        validate_data(&item.id, &item.data)?;
        let key = scope.key()?;
        let payload = if item.deleted {
            serde_json::json!({"id": item.id}).to_string()
        } else {
            item.data.to_string()
        };
        let tx = sql(self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        let saved = sql(tx.execute(
            "INSERT OR REPLACE INTO sync_inflight(scope,kind,id,version,base_version,payload,deleted)
             SELECT scope,kind,id,local_version,cloud_version,?7,tombstone FROM records
             WHERE scope=?1 AND kind=?2 AND id=?3 AND revision=?4 AND local_version=?5
             AND cloud_version=?6 AND dirty=1 AND conflict IS NULL AND tombstone=?8",
            params![key, item.kind, item.id, item.revision, item.version, item.base_version, payload, item.deleted],
        ))?;
        if saved != 1 {
            return Err("기기 기록이 전송 준비 중 바뀌었습니다. 최신 기록을 다시 전송하세요.".into());
        }
        sql(tx.execute(
            "DELETE FROM sync_inflight WHERE scope=?1 AND kind=?2 AND id=?3 AND position IN (
                SELECT position FROM sync_inflight WHERE scope=?1 AND kind=?2 AND id=?3
                ORDER BY position DESC LIMIT -1 OFFSET 8
            )",
            params![key, item.kind, item.id],
        ))?;
        sql(tx.commit())
    }

    pub fn acknowledge(&mut self, scope: &Scope, item: &SyncRecord) -> Result<()> {
        validate_kind(scope, &item.kind)?;
        let key = scope.key()?;
        let tx = sql(self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        let changed = sql(tx.execute(
            "UPDATE records SET cloud_version=?4,dirty=CASE WHEN revision=?5 AND local_version=?4 THEN 0 ELSE dirty END
             WHERE scope=?1 AND kind=?2 AND id=?3 AND cloud_version=?6 AND dirty=1
             AND NOT EXISTS(SELECT 1 FROM sync_retired_versions WHERE scope=?1 AND kind=?2 AND id=?3 AND version=?4)",
            params![key, item.kind, item.id, item.version, item.revision, item.base_version],
        ))?;
        if changed == 1 {
            retire_cloud_version(&tx, &key, &item.kind, &item.id, &item.base_version, &item.version)?;
        }
        sql(tx.commit())
    }
    pub fn receive(&mut self, scope: &Scope, item: &SyncRecord) -> Result<()> {
        if !matches!(scope, Scope::Account(_)) {
            return Err("로그인 계정이 필요합니다.".into());
        }
        validate_kind(scope, &item.kind)?;
        validate_data(&item.id, &item.data)?;
        if item.version.is_empty() || item.version.len() > 100 {
            return Err("서버 수정 버전 오류".into());
        }
        let key = scope.key()?;
        let tx = sql(self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        let current: Option<(String, String, bool, String, bool, bool)> = sql(tx.query_row(
            "SELECT cloud_version,local_version,dirty,data,tombstone,conflict IS NOT NULL
             FROM records WHERE scope=?1 AND kind=?2 AND id=?3",
            params![key,item.kind,item.id],
            |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?)),
        ).optional())?;
        if let Some((version, local_version, dirty, data, deleted, conflicted)) = current {
            if version == item.version {
                return Ok(());
            }
            let retired: bool = sql(tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM sync_retired_versions WHERE scope=?1 AND kind=?2 AND id=?3 AND version=?4)",
                params![key, item.kind, item.id, item.version], |row| row.get(0),
            ))?;
            if retired {
                return Ok(());
            }
            let compare_content = local_version == item.version ||
                (dirty && !conflicted && matches!(item.kind.as_str(), "note" | "journal"));
            let same_content = if !compare_content || deleted != item.deleted {
                false
            } else if deleted {
                item.data == serde_json::json!({"id": item.id})
            } else {
                serde_json::from_str::<Value>(&data).map_err(|e| e.to_string())? == item.data
            };
            let same_local = same_content && local_version == item.version;
            let upload = if dirty {
                let sent: Option<(String, bool)> = sql(tx.query_row(
                    "SELECT payload,deleted FROM sync_inflight WHERE scope=?1 AND kind=?2 AND id=?3
                     AND version=?4 AND base_version=?5",
                    params![key, item.kind, item.id, item.version, version],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                ).optional())?;
                match sent {
                    Some((payload, deleted)) => {
                        if deleted == item.deleted && serde_json::from_str::<Value>(&payload).map_err(|e| e.to_string())? == item.data {
                            UploadEvidence::Match
                        } else {
                            UploadEvidence::Mismatch
                        }
                    }
                    None => UploadEvidence::None,
                }
            } else {
                UploadEvidence::None
            };
            let has_live_attachments = item.kind == "note" && !item.deleted
                && item.data.get("deleted").and_then(Value::as_bool) != Some(true)
                && item.data.get("attachments").and_then(Value::as_array).is_some_and(|files| !files.is_empty());
            let converged = same_content && !conflicted && upload == UploadEvidence::None && !has_live_attachments;
            let decision = incoming_decision(dirty, conflicted, same_local || converged, upload);
            if matches!(decision, IncomingDecision::ConfirmCurrent | IncomingDecision::ConfirmPrevious) {
                let confirmed_local = decision == IncomingDecision::ConfirmCurrent;
                sql(tx.execute(
                    "UPDATE records SET cloud_version=?4,dirty=CASE WHEN ?5 THEN 0 ELSE dirty END,
                     local_version=CASE WHEN ?5 THEN ?4 ELSE local_version END
                     WHERE scope=?1 AND kind=?2 AND id=?3",
                    params![key, item.kind, item.id, item.version, confirmed_local],
                ))?;
                retire_cloud_version(&tx, &key, &item.kind, &item.id, &version, &item.version)?;
                return sql(tx.commit());
            }
            let needs_review = decision == IncomingDecision::Review;
            if !needs_review {
                retire_cloud_version(&tx, &key, &item.kind, &item.id, &version, &item.version)?;
            }
            if !needs_review && item.deleted {
                sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
                sql(tx.execute("UPDATE records SET cloud_version=?4,local_version=?4,tombstone=1,dirty=0,conflict=NULL,revision=(SELECT revision FROM state WHERE id=1) WHERE scope=?1 AND kind=?2 AND id=?3",params![key,item.kind,item.id,item.version]))?;
                return sql(tx.commit());
            }
            // A delayed confirmation can clear dirty while an unresolved conflict remains.
            if needs_review {
                sql(tx.execute(
                    "UPDATE records SET conflict=?4 WHERE scope=?1 AND kind=?2 AND id=?3",
                    params![
                        key,
                        item.kind,
                        item.id,
                        serde_json::to_string(item).map_err(|e| e.to_string())?
                    ],
                ))?;
                return sql(tx.commit());
            }
        }
        sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
        sql(tx.execute("INSERT INTO records(scope,kind,id,data,revision,cloud_version,local_version,dirty,tombstone) VALUES(?1,?2,?3,?4,(SELECT revision FROM state WHERE id=1),?5,?5,0,?6) ON CONFLICT(scope,kind,id) DO UPDATE SET data=excluded.data,revision=excluded.revision,cloud_version=excluded.cloud_version,local_version=excluded.local_version,dirty=0,tombstone=excluded.tombstone,conflict=NULL",params![key,item.kind,item.id,item.data.to_string(),item.version,item.deleted]))?;
        sql(tx.commit())
    }
    pub fn conflicts(&self, scope: &Scope) -> Result<Vec<SyncRecord>> {
        let mut stmt = sql(self
            .conn
            .prepare("SELECT conflict FROM records WHERE scope=?1 AND conflict IS NOT NULL AND (kind!='note_settings' OR id='notes-preferences')"))?;
        let rows = sql(stmt.query_map([scope.key()?], |r| r.get::<_, String>(0)))?;
        rows.map(|r| serde_json::from_str(&sql(r)?).map_err(|e| e.to_string()))
            .collect()
    }
    pub fn sync_local_baseline(&self, scope: &Scope, kind: &str, id: &str) -> Result<Value> {
        validate_kind(scope, kind)?;
        let row: Option<(String,i64,bool,String)> = sql(self.conn.query_row(
            "SELECT data,revision,tombstone,local_version FROM records WHERE scope=?1 AND kind=?2 AND id=?3",
            params![scope.key()?,kind,id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional())?;
        match row {
            Some((raw,revision,deleted,version)) => Ok(serde_json::json!({"data":serde_json::from_str::<Value>(&raw).map_err(|e|e.to_string())?,"revision":revision,"deleted":deleted,"version":version})),
            None => Ok(Value::Null),
        }
    }
    pub fn resolve_compared_preserving(&mut self, scope: &Scope, kind: &str, id: &str,
        use_remote: bool, expected_remote: &Value, expected_local: &Value, directory: &Path) -> Result<PathBuf> {
        if self.sync_local_baseline(scope,kind,id)? != *expected_local {
            return Err("기기 내용이 비교 후 바뀌었습니다. 충돌 확인을 다시 열어 주세요.".into());
        }
        let conflict = self.conflict_for(scope, kind, id)?;
        if serde_json::json!({"version":conflict.version,"deleted":conflict.deleted,"data":conflict.data}) != *expected_remote {
            return Err("서버 내용이 비교 후 바뀌었습니다. 충돌 확인을 다시 열어 주세요.".into());
        }
        let backup = self.backup(directory)?;
        self.resolve_conflict(scope, use_remote, &conflict)?;
        Ok(backup)
    }

    fn conflict_for(&self, scope: &Scope, kind: &str, id: &str) -> Result<SyncRecord> {
        validate_kind(scope, kind)?;
        self.conflicts(scope)?.into_iter().find(|r| r.kind == kind && r.id == id)
            .ok_or_else(|| "충돌 항목이 없습니다.".into())
    }

    /// Preserve both local rows and pending remote envelopes before choosing a side.
    pub fn resolve_preserving(&mut self, scope: &Scope, kind: &str, id: &str,
        use_remote: bool, expected_version: &str, directory: &Path) -> Result<PathBuf> {
        let conflict = self.conflict_for(scope, kind, id)?;
        if conflict.version != expected_version { return Err("충돌 내용이 변경되었습니다. 다시 확인해 주세요.".into()); }
        let backup = self.backup(directory)?;
        self.resolve_conflict(scope, use_remote, &conflict)?;
        Ok(backup)
    }

    pub fn resolve(&mut self, scope: &Scope, kind: &str, id: &str, use_remote: bool, expected_version: &str) -> Result<()> {
        let conflict = self.conflict_for(scope, kind, id)?;
        if conflict.version != expected_version { return Err("충돌 내용이 변경되었습니다. 다시 확인해 주세요.".into()); }
        self.resolve_conflict(scope, use_remote, &conflict)
    }

    fn resolve_conflict(&mut self, scope: &Scope, use_remote: bool, item: &SyncRecord) -> Result<()> {
        let (kind, id) = (item.kind.as_str(), item.id.as_str());
        let expected_conflict = serde_json::to_string(item).map_err(|e| e.to_string())?;
        let tx = sql(self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
        let key = scope.key()?;
        let previous: String = sql(tx.query_row(
            "SELECT cloud_version FROM records WHERE scope=?1 AND kind=?2 AND id=?3",
            params![key, kind, id], |row| row.get(0),
        ))?;
        let changed = if use_remote {
            validate_data(&item.id, &item.data)?;
            sql(tx.execute("UPDATE state SET revision=revision+1 WHERE id=1", []))?;
            sql(tx.execute("UPDATE records SET data=CASE WHEN ?6 THEN data ELSE ?4 END,cloud_version=?5,local_version=?5,tombstone=?6,dirty=0,conflict=NULL,revision=(SELECT revision FROM state WHERE id=1) WHERE scope=?1 AND kind=?2 AND id=?3 AND conflict=?7",params![scope.key()?,kind,id,item.data.to_string(),item.version,item.deleted,expected_conflict]))?
        } else {
            sql(tx.execute("UPDATE records SET conflict=NULL,cloud_version=?4,dirty=1,local_version=?6 WHERE scope=?1 AND kind=?2 AND id=?3 AND conflict=?5",params![key,kind,id,item.version,expected_conflict,Uuid::new_v4().to_string()]))?
        };
        if changed != 1 {
            return Err("충돌 내용이 변경되었습니다. 다시 확인해 주세요.".into());
        }
        retire_cloud_version(&tx, &key, kind, id, &previous, &item.version)?;
        sql(tx.execute("DELETE FROM sync_inflight WHERE scope=?1 AND kind=?2 AND id=?3", params![key, kind, id]))?;
        sql(tx.commit())
    }

    pub fn check_snapshot(path: &Path) -> Result<()> {
        let source = sql(Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        ))?;
        let version: i64 = sql(source.query_row("PRAGMA user_version", [], |r| r.get(0)))?;
        let check: String = sql(source.query_row("PRAGMA integrity_check", [], |r| r.get(0)))?;
        if version != 2 || check != "ok" {
            return Err("지원하지 않거나 손상된 백업입니다.".into());
        }
        let revision: i64 =
            sql(source.query_row("SELECT revision FROM state WHERE id=1", [], |r| r.get(0)))?;
        if revision < 0 {
            return Err("백업 revision 오류".into());
        }
        // Validate the exact table projection before changing any live data.
        sql(source.prepare("SELECT scope,kind,id,data,revision,cloud_version,local_version,dirty,tombstone,conflict FROM records"))?;
        Ok(())
    }
    pub fn get_record(&self, scope: &Scope, kind: &str, id: &str) -> Result<Option<Record>> {
        validate_kind(scope, kind)?;
        let row:Option<(String,i64)>=sql(self.conn.query_row("SELECT data,revision FROM records WHERE scope=?1 AND kind=?2 AND id=?3 AND tombstone=0",params![scope.key()?,kind,id],|r|Ok((r.get(0)?,r.get(1)?))).optional())?;
        row.map(|(data, revision)| {
            Ok(Record {
                id: id.into(),
                data: serde_json::from_str(&data).map_err(|e| e.to_string())?,
                revision,
            })
        })
        .transpose()
    }
    pub fn restore_snapshot(&mut self, path: &Path) -> Result<()> {
        Self::check_snapshot(path)?;
        sql(self.conn.execute(
            "ATTACH DATABASE ?1 AS saved_snapshot",
            [path.to_string_lossy().as_ref()],
        ))?;
        let result = (|| {
            let has_quarantine: bool = sql(self.conn.query_row("SELECT EXISTS(SELECT 1 FROM saved_snapshot.sqlite_master WHERE type='table' AND name='sync_receive')",[],|r|r.get(0)))?;
            let has_initial_sets: bool = sql(self.conn.query_row("SELECT EXISTS(SELECT 1 FROM saved_snapshot.sqlite_master WHERE type='table' AND name='journal_initial_sets')",[],|r|r.get(0)))?;
            let tx = sql(self
                .conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate))?;
            if has_quarantine {
                sql(tx.execute_batch("CREATE TABLE IF NOT EXISTS sync_receive(scope TEXT NOT NULL, id TEXT NOT NULL, raw TEXT NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(scope,id,raw));"))?;
                sql(tx.execute("INSERT OR IGNORE INTO sync_receive(scope,id,raw,active) SELECT scope,id,raw,0 FROM saved_snapshot.sync_receive WHERE scope LIKE 'account:%' AND length(id)<=1500 AND length(raw)<=2097152 AND json_valid(raw)",[]))?;
            }
            sql(tx.execute_batch("CREATE TABLE IF NOT EXISTS journal_initial_sets(scope TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(scope,name)); DELETE FROM journal_initial_sets;"))?;
            if has_initial_sets {
                sql(tx.execute("INSERT INTO journal_initial_sets SELECT scope,name FROM saved_snapshot.journal_initial_sets WHERE scope LIKE 'account:%' AND name='archive-journal-initial-v1'",[]))?;
            }
            sql(tx.execute_batch("DELETE FROM sync_retired_versions; DELETE FROM sync_inflight; DELETE FROM records;"))?;
            // Keep the saved local edit. The next confirmed listener baseline
            // will rebuild conflicts against the current server, if necessary.
            sql(tx.execute("INSERT INTO records(scope,kind,id,data,revision,cloud_version,local_version,dirty,tombstone,conflict) SELECT scope,kind,id,data,(SELECT revision FROM state WHERE id=1)+row_number() OVER (ORDER BY scope,kind,id),cloud_version,local_version,CASE WHEN conflict IS NOT NULL THEN 1 ELSE dirty END,tombstone,NULL FROM saved_snapshot.records",[]))?;
            sql(tx.execute("UPDATE state SET revision=MAX(revision,COALESCE((SELECT MAX(revision) FROM records),revision))+1 WHERE id=1",[]))?;
            sql(tx.commit())
        })();
        let detached = sql(self.conn.execute("DETACH DATABASE saved_snapshot", []));
        result?;
        detached?;
        Ok(())
    }

    pub fn backup(&self, directory: &Path) -> Result<PathBuf> {
        std::fs::create_dir_all(directory).map_err(|e| e.to_string())?;
        let path = directory.join(format!("archive-{}.sqlite3", Uuid::new_v4()));
        // SQLite's backup API includes committed WAL data, unlike copying just the DB file.
        sql(self
            .conn
            .backup(rusqlite::MAIN_DB, &path, rusqlite::backup::NO_PROGRESS))?;
        let check = sql(Connection::open_with_flags(
            &path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        ))?;
        let integrity: String = sql(check.query_row("PRAGMA integrity_check", [], |r| r.get(0)))?;
        if integrity != "ok" {
            return Err("백업 무결성 검사가 실패했습니다.".into());
        }
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn setup() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        (dir, db)
    }
    fn put(db: &mut Database, scope: &Scope, id: &str) -> Record {
        db.put(scope, "note", id, json!({"id":id,"title":"original"}), 0)
            .unwrap()
    }

    fn account() -> Scope {
        Scope::Account("alice".into())
    }
    #[test]
    fn journal_selection_is_atomic_and_preserves_account_tombstones() {
        let (_dir, mut db) = setup();
        let scope = account();
        let timestamp = "2026-11-08T01:00:00.000Z";
        let first = db.put(&scope, "journal", "a", json!({"id":"a","future":{"field":1}}), 0).unwrap();
        let second = db.put(&scope, "journal", "b", json!({"id":"b"}), 0).unwrap();
        let stale = vec![(first.id.clone(), first.revision), (second.id.clone(), second.revision + 1)];
        assert!(db.change_journal_selection(&scope, &stale, "trash", timestamp).is_err());
        assert_eq!(db.get_record(&scope, "journal", "a").unwrap().unwrap().data, first.data);
        let rows = vec![(first.id, first.revision), (second.id, second.revision)];
        db.change_journal_selection(&scope, &rows, "trash", timestamp).unwrap();
        let trashed = db.list(&scope, "journal").unwrap();
        assert!(trashed.iter().all(|row| row.data["deleted"] == true && row.data["updatedAt"] == timestamp));
        assert_eq!(trashed[0].data["future"]["field"], 1);
        db.change_journal_selection(&scope, &[(trashed[0].id.clone(), trashed[0].revision)], "restore", timestamp).unwrap();
        db.change_journal_selection(&scope, &[(trashed[1].id.clone(), trashed[1].revision)], "purge", timestamp).unwrap();
        assert_eq!(db.list(&scope, "journal").unwrap().len(), 1);
        assert!(db.pending(&scope).unwrap().iter().any(|row| row.id == "b" && row.deleted));
        assert!(db.list(&Scope::Guest, "journal").unwrap().is_empty());
    }
    #[test]
    fn journal_conflict_copy_is_insert_only_across_reopen_edit_and_purge() {
        let (dir, mut db) = setup();
        let scope = account();
        db.put(&scope, "journal", "original", json!({"id":"original"}), 0).unwrap();
        let local = db.sync_local_baseline(&scope, "journal", "original").unwrap();
        let id = format!("journal-copy-{}", local["version"].as_str().unwrap());
        let data = json!({"id":id,"title":"saved"});
        assert!(db.put_journal_conflict_copy(&Scope::Guest, &id, data.clone()).is_err());
        assert!(db.put_journal_conflict_copy(&scope, &id, data.clone()).unwrap());

        let mut reopened = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        let first = reopened.get_record(&scope, "journal", &id).unwrap().unwrap();
        let edited = json!({"id":id,"title":"edited"});
        let edit = reopened.put(&scope, "journal", &id, edited.clone(), first.revision).unwrap();
        let revision = reopened.revision().unwrap();
        assert!(!db.put_journal_conflict_copy(&scope, &id, data.clone()).unwrap());
        assert_eq!(db.get_record(&scope, "journal", &id).unwrap().unwrap().data, edited);
        assert_eq!(db.revision().unwrap(), revision);

        reopened.remove(&scope, "journal", &id, edit.revision).unwrap();
        assert!(!db.put_journal_conflict_copy(&scope, &id, data.clone()).unwrap());
        assert!(db.get_record(&scope, "journal", &id).unwrap().is_none());
        let other = Scope::Account("bob".into());
        assert!(db.put_journal_conflict_copy(&other, &id, data).unwrap());
    }
    #[test]
    fn journal_initial_seed_is_atomic_idempotent_and_keeps_edits_tombstones_and_scopes() {
        let (_dir,mut db)=setup();
        let a=account();
        let version="11111111-1111-4111-8111-111111111111".to_string();
        let first=json!({"id":"j1","title":"원본","kind":"만화","rating":0,"orderKey":"0:00000001"});
        let second=json!({"id":"j2","title":"둘째","kind":"드라마","rating":0,"orderKey":"0:00000002"});
        let entries=vec![(first.clone(),version.clone()),(second.clone(),version.clone())];
        assert!(db.add_initial_journals(&Scope::Guest,"initial",&entries).is_err());
        let invalid=vec![(first.clone(),version.clone()),(second.clone(),"bad-version".into())];
        assert!(db.add_initial_journals(&a,"initial",&invalid).is_err());
        assert!(db.list(&a,"journal").unwrap().is_empty());
        assert_eq!(db.add_initial_journals(&a,"initial",&entries).unwrap(),2);
        let old=db.get_record(&a,"journal","j1").unwrap().unwrap();
        let mut edited=first.clone();edited["title"]=json!("수정");
        db.put(&a,"journal","j1",edited.clone(),old.revision).unwrap();
        let removed=db.get_record(&a,"journal","j2").unwrap().unwrap();
        db.remove(&a,"journal","j2",removed.revision).unwrap();
        assert_eq!(db.add_initial_journals(&a,"initial",&entries).unwrap(),0);
        assert_eq!(db.get_record(&a,"journal","j1").unwrap().unwrap().data,edited);
        assert!(db.get_record(&a,"journal","j2").unwrap().is_none());
        let other=Scope::Account("bob".into());
        assert_eq!(db.add_initial_journals(&other,"initial",&entries).unwrap(),2);
        // Even a distinct set cannot resurrect an existing tombstone or overwrite an edit.
        assert_eq!(db.add_initial_journals(&a,"other-set",&entries).unwrap(),0);
        assert!(db.get_record(&a,"journal","j2").unwrap().is_none());
        assert_eq!(db.get_record(&a,"journal","j1").unwrap().unwrap().data,edited);
    }
    #[test]
    fn notes_and_journals_preserve_both_sides_and_reject_stale_decisions() {
        for kind in ["note", "journal"] {
            for remote_delete in [false, true] {
                for use_remote in [false, true] {
                    let (dir, mut db) = setup();
                    db.put(&account(),kind,"n",json!({"id":"n","title":"local","rating":5}),0).unwrap();
                    let mut remote = db.pending(&account()).unwrap()[0].clone();
                    remote.version=Uuid::new_v4().to_string();
                    remote.data=json!({"id":"n","title":"remote","rating":1});
                    remote.deleted=remote_delete;
                    db.receive(&account(),&remote).unwrap();
                    let folder=dir.path().join("protected");
                    assert!(db.resolve_preserving(&account(),kind,"n",use_remote,"stale",&folder).is_err());
                    assert!(!folder.exists());
                    let blocked=dir.path().join("not-a-directory");std::fs::write(&blocked,b"occupied").unwrap();
                    assert!(db.resolve_preserving(&account(),kind,"n",use_remote,&remote.version,&blocked).is_err());
                    assert_eq!(db.conflicts(&account()).unwrap().len(),1);
                    let copy=db.resolve_preserving(&account(),kind,"n",use_remote,&remote.version,&folder).unwrap();
                    let saved=Database::open(&copy).unwrap();
                    assert_eq!(saved.get_record(&account(),kind,"n").unwrap().unwrap().data["title"],"local");
                    assert_eq!(serde_json::to_value(&saved.conflicts(&account()).unwrap()[0]).unwrap(),serde_json::to_value(&remote).unwrap());
                    assert!(db.conflicts(&account()).unwrap().is_empty());
                    let chosen=db.get_record(&account(),kind,"n").unwrap();
                    if use_remote && remote_delete { assert!(chosen.is_none()); }
                    else { assert_eq!(chosen.unwrap().data["title"],if use_remote {"remote"} else {"local"}); }
                }
            }
        }
    }
    #[test]
    fn conflict_decision_requires_the_entire_compared_local_snapshot() {
        for kind in ["note","journal"] {
            let (dir,mut db)=setup();
            let first=db.put(&account(),kind,"n",json!({"id":"n","title":"A","future":{"keep":1}}),0).unwrap();
            let mut remote=db.pending(&account()).unwrap()[0].clone();
            remote.version=Uuid::new_v4().to_string();remote.data=json!({"id":"n","title":"server"});
            db.receive(&account(),&remote).unwrap();
            let compared=db.sync_local_baseline(&account(),kind,"n").unwrap();
            let compared_remote=json!({"version":remote.version,"data":remote.data,"deleted":remote.deleted});
            db.put(&account(),kind,"n",json!({"id":"n","title":"A","future":{"keep":2}}),first.revision).unwrap();
            let folder=dir.path().join("compared-backup");
            assert!(db.resolve_compared_preserving(&account(),kind,"n",true,&compared_remote,&compared,&folder).is_err());
            assert!(!folder.exists());
            assert_eq!(db.conflicts(&account()).unwrap().len(),1);
            let fresh=db.sync_local_baseline(&account(),kind,"n").unwrap();
            let copy=db.resolve_compared_preserving(&account(),kind,"n",true,&compared_remote,&fresh,&folder).unwrap();
            let saved=Database::open(&copy).unwrap();
            assert_eq!(saved.get_record(&account(),kind,"n").unwrap().unwrap().data["future"]["keep"],2);
            assert_eq!(db.get_record(&account(),kind,"n").unwrap().unwrap().data["title"],"server");
        }
    }
    #[test]
    fn conflict_decision_rejects_a_changed_server_snapshot_even_when_the_version_is_reused() {
        let (dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        let local = db.sync_local_baseline(&account(), "note", "n").unwrap();
        let mut remote = db.pending(&account()).unwrap().remove(0);
        remote.version = Uuid::new_v4().to_string();
        remote.data = json!({"id":"n","title":"server","future":{"value":1}});
        db.receive(&account(), &remote).unwrap();
        let compared = json!({"version":remote.version,"deleted":remote.deleted,"data":remote.data});

        remote.data["future"]["value"] = json!(2);
        db.receive(&account(), &remote).unwrap();
        let folder = dir.path().join("remote-review-backup");
        assert!(db.resolve_compared_preserving(&account(), "note", "n", true, &compared, &local, &folder).is_err());
        assert!(!folder.exists());
        assert_eq!(db.get_record(&account(), "note", "n").unwrap().unwrap().data, row.data);

        let fresh = json!({"version":remote.version,"deleted":remote.deleted,"data":remote.data});
        db.resolve_compared_preserving(&account(), "note", "n", true, &fresh, &local, &folder).unwrap();
        assert_eq!(db.get_record(&account(), "note", "n").unwrap().unwrap().data, remote.data);
    }
    #[test]
    fn note_organization_persists_in_private_scopes_and_never_in_shared_music() {
        let (dir, mut db) = setup();
        let records = [
            ("note_folder", "private-folder", json!({
                "id":"private-folder","title":"private","type":"folder","tags":[],"match":"all"
            })),
            ("note_settings", "notes-preferences", json!({
                "id":"notes-preferences","sort":"updatedAt","layout":"list","descending":true
            })),
        ];
        for (kind, id, data) in &records {
            db.put(&account(), kind, id, data.clone(), 0).unwrap();
            assert!(db.list(&Scope::Guest, kind).unwrap().is_empty());
            assert!(db
                .list(&Scope::Account("bob".into()), kind)
                .unwrap()
                .is_empty());
            assert!(db
                .put(&Scope::Shared, kind, id, data.clone(), 0)
                .is_err());
        }
        let pending = db.pending(&account()).unwrap();
        assert_eq!(pending.len(), 2);
        for (kind, id, data) in &records {
            assert!(pending.iter().any(|row|
                row.kind == *kind && row.id == *id && &row.data == data && !row.deleted
            ), "missing pending record: {kind}/{id}");
        }
        db.private_checkpoint().unwrap();
        drop(db);
        let db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        for (kind, id, data) in records {
            assert_eq!(db.list(&account(), kind).unwrap().len(), 1);
            assert_eq!(db.get_record(&account(), kind, id).unwrap().unwrap().data, data);
        }
    }
    #[test]
    fn field_patch_keeps_other_window_fields_and_rejects_same_field() {
        let (_dir, mut db) = setup();
        put(&mut db, &Scope::Guest, "n");
        db.patch(
            &Scope::Guest,
            "note",
            "n",
            json!({"body":"other window"}),
            json!({"body":null}),
        )
        .unwrap();
        db.patch(
            &Scope::Guest,
            "note",
            "n",
            json!({"title":"new"}),
            json!({"title":"original"}),
        )
        .unwrap();
        assert_eq!(
            db.list(&Scope::Guest, "note").unwrap()[0].data["body"],
            "other window"
        );
        assert!(db
            .patch(
                &Scope::Guest,
                "note",
                "n",
                json!({"title":"stale"}),
                json!({"title":"original"})
            )
            .is_err());
    }
    #[test]
    fn outbox_survives_restart_and_ack_does_not_erase_newer_edit() {
        let (dir, mut db) = setup();
        let original = put(&mut db, &account(), "n");
        let sent = db.pending(&account()).unwrap().remove(0);
        drop(db);
        let mut db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        assert_eq!(db.pending(&account()).unwrap()[0].version, sent.version);
        db.put(
            &account(),
            "note",
            "n",
            json!({"id":"n","title":"newer"}),
            original.revision,
        )
        .unwrap();
        db.acknowledge(&account(), &sent).unwrap();
        let next = db.pending(&account()).unwrap().remove(0);
        assert_eq!(next.data["title"], "newer");
        assert_eq!(next.base_version, sent.version);
        db.receive(&account(), &sent).unwrap();
        assert_eq!(
            db.list(&account(), "note").unwrap()[0].data["title"],
            "newer"
        );
    }
    #[test]
    fn accepted_commit_echo_after_restart_is_acknowledged() {
        let (_dir, mut db) = setup();
        put(&mut db, &account(), "n");
        let sent = db.pending(&account()).unwrap().remove(0);
        db.receive(&account(), &sent).unwrap();
        assert!(db.pending(&account()).unwrap().is_empty());
        assert!(db.conflicts(&account()).unwrap().is_empty());
    }
    #[test]
    fn exact_inflight_echo_after_restart_advances_only_the_base_of_a_newer_edit() {
        let (dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        let sent = db.pending(&account()).unwrap().remove(0);
        db.remember_sync_write(&account(), &sent).unwrap();
        db.put(&account(), "note", "n", json!({"id":"n","title":"new edit","future":{"keep":true}}), row.revision).unwrap();
        assert!(db.remember_sync_write(&account(), &sent).is_err());
        drop(db);

        let mut db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        db.receive(&account(), &sent).unwrap();
        assert!(db.conflicts(&account()).unwrap().is_empty());
        let next = db.pending(&account()).unwrap().remove(0);
        assert_eq!(next.base_version, sent.version);
        assert_eq!(next.data["title"], "new edit");
        assert_eq!(next.data["future"], json!({"keep":true}));
    }
    #[test]
    fn a_mismatched_inflight_echo_does_not_acknowledge_a_local_write() {
        let (_dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        let mut sent = db.pending(&account()).unwrap().remove(0);
        db.remember_sync_write(&account(), &sent).unwrap();
        db.put(&account(), "note", "n", json!({"id":"n","title":"new edit"}), row.revision).unwrap();
        sent.data["title"] = json!("unexpected server content");
        db.receive(&account(), &sent).unwrap();
        assert_eq!(db.conflicts(&account()).unwrap()[0].data, sent.data);
        assert_eq!(db.list(&account(), "note").unwrap()[0].data["title"], "new edit");
    }
    #[test]
    fn altered_echo_cannot_confirm_even_if_it_matches_the_newer_local_edit() {
        let (_dir, mut db) = setup();
        let scope = account();
        let original = put(&mut db, &scope, "n");
        let mut echo = db.pending(&scope).unwrap().remove(0);
        db.remember_sync_write(&scope, &echo).unwrap();
        let newer = json!({"id":"n","title":"new edit"});
        db.put(&scope, "note", "n", newer.clone(), original.revision).unwrap();
        echo.data = newer.clone();
        db.receive(&scope, &echo).unwrap();
        assert_eq!(db.conflicts(&scope).unwrap()[0].version, echo.version);
        assert_eq!(db.get_record(&scope, "note", "n").unwrap().unwrap().data, newer);
    }

    #[test]
    fn listener_replay_cannot_resolve_a_conflict_after_a_late_confirmation() {
        for kind in ["note", "journal"] {
            let (dir, mut db) = setup();
            let local = json!({"id":"entry","title":"device","future":{"keep":true}});
            db.put(&account(), kind, "entry", local.clone(), 0).unwrap();
            let sent = db.pending(&account()).unwrap().remove(0);
            let mut remote = sent.clone();
            remote.version = Uuid::new_v4().to_string();
            remote.data["title"] = json!("other device");
            db.receive(&account(), &remote).unwrap();
            db.acknowledge(&account(), &sent).unwrap();
            drop(db);

            let mut db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
            db.receive(&account(), &remote).unwrap();
            assert_eq!(db.conflicts(&account()).unwrap()[0].version, remote.version);
            assert_eq!(db.get_record(&account(), kind, "entry").unwrap().unwrap().data, local);

            remote.version = Uuid::new_v4().to_string();
            remote.deleted = true;
            remote.data = json!({"id":"entry"});
            db.receive(&account(), &remote).unwrap();
            assert_eq!(db.conflicts(&account()).unwrap()[0].version, remote.version);
            assert_eq!(db.get_record(&account(), kind, "entry").unwrap().unwrap().data, local);
            db.resolve(&account(), kind, "entry", true, &remote.version).unwrap();
            assert!(db.get_record(&account(), kind, "entry").unwrap().is_none());
        }
    }
    #[test]
    fn identical_note_or_journal_payload_converges_with_a_different_server_version() {
        for kind in ["note", "journal"] {
            let (_dir, mut db) = setup();
            let local = json!({"id":"entry","title":"same","future":{"keep":true}});
            db.put(&account(), kind, "entry", local.clone(), 0).unwrap();
            let mut remote = db.pending(&account()).unwrap().remove(0);
            remote.version = Uuid::new_v4().to_string();
            db.receive(&account(), &remote).unwrap();
            assert!(db.conflicts(&account()).unwrap().is_empty());
            assert!(db.pending(&account()).unwrap().is_empty());
            let row = db.get_record(&account(), kind, "entry").unwrap().unwrap();
            assert_eq!(row.data, local);
            db.put(&account(), kind, "entry", json!({"id":"entry","title":"new","future":{"keep":true}}), row.revision).unwrap();
            assert_eq!(db.pending(&account()).unwrap()[0].base_version, remote.version);
        }
    }
    #[test]
    fn a_superseded_attempt_cannot_undo_an_explicit_conflict_choice() {
        for use_remote in [true, false] {
            let (_dir, mut db) = setup();
            put(&mut db, &account(), "n");
            let sent = db.pending(&account()).unwrap().remove(0);
            db.remember_sync_write(&account(), &sent).unwrap();
            let mut remote = sent.clone();
            remote.version = Uuid::new_v4().to_string();
            remote.data["title"] = json!("remote choice");
            db.receive(&account(), &remote).unwrap();
            db.resolve(&account(), "note", "n", use_remote, &remote.version).unwrap();
            db.receive(&account(), &sent).unwrap();
            assert!(db.conflicts(&account()).unwrap().is_empty());
            if use_remote {
                assert_eq!(db.get_record(&account(), "note", "n").unwrap().unwrap().data, remote.data);
            } else {
                let next = db.pending(&account()).unwrap().remove(0);
                assert_eq!(next.base_version, remote.version);
                assert_eq!(next.data, sent.data);
                assert_ne!(next.version, sent.version);
            }
        }
    }
    #[test]
    fn a_retry_of_the_newer_pending_token_survives_an_older_confirmation() {
        let (_dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        let earlier = db.pending(&account()).unwrap().remove(0);
        db.remember_sync_write(&account(), &earlier).unwrap();
        db.put(&account(), "note", "n", json!({"id":"n","title":"newer"}), row.revision).unwrap();
        let later = db.pending(&account()).unwrap().remove(0);
        db.remember_sync_write(&account(), &later).unwrap();
        db.receive(&account(), &earlier).unwrap();
        let retry = db.pending(&account()).unwrap().remove(0);
        assert_eq!(retry.version, later.version);
        assert_eq!(retry.base_version, earlier.version);
        db.remember_sync_write(&account(), &retry).unwrap();
        db.acknowledge(&account(), &retry).unwrap();
        assert!(db.pending(&account()).unwrap().is_empty());
    }
    #[test]
    fn note_purge_requires_an_unchanged_trashed_note() {
        let (_dir, mut db) = setup();
        let scope = account();
        let active = db.put(&scope, "note", "n", json!({"id":"n","deleted":false,"future":{"keep":true}}), 0).unwrap();
        assert!(db.purge_note(&scope, "n", active.revision).is_err());
        let trashed = db.patch(&scope, "note", "n", json!({"deleted":true}), json!({"deleted":false})).unwrap();
        assert!(db.purge_note(&scope, "n", active.revision).is_err());
        let restored = db.patch(&scope, "note", "n", json!({"deleted":false}), json!({"deleted":true})).unwrap();
        assert!(db.purge_note(&scope, "n", trashed.revision).is_err());
        let trashed = db.patch(&scope, "note", "n", json!({"deleted":true}), restored.data).unwrap();
        db.purge_note(&scope, "n", trashed.revision).unwrap();
        let pending = db.pending(&scope).unwrap().remove(0);
        assert!(pending.deleted);
        assert_eq!(pending.data["future"], json!({"keep":true}));
    }

    #[test]
    fn purge_echo_after_restart_matches_the_wire_payload_and_keeps_the_original() {
        let (dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        db.remove(&account(), "note", "n", row.revision).unwrap();
        let mut echo = db.pending(&account()).unwrap().remove(0);
        echo.data = json!({"id":"n"});
        drop(db);

        let mut db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        db.receive(&account(), &echo).unwrap();
        assert!(db.pending(&account()).unwrap().is_empty());
        assert!(db.conflicts(&account()).unwrap().is_empty());
        let original = db.sync_local_baseline(&account(), "note", "n").unwrap();
        assert_eq!(original["data"], row.data);
        assert_eq!(original["deleted"], json!(true));
    }
    #[test]
    fn late_cloud_versions_cannot_restore_a_purge_or_replace_a_newer_local_edit() {
        let (dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        let first = db.pending(&account()).unwrap().remove(0);
        db.acknowledge(&account(), &first).unwrap();
        db.remove(&account(), "note", "n", row.revision).unwrap();
        let purge = db.pending(&account()).unwrap().remove(0);
        db.acknowledge(&account(), &purge).unwrap();
        drop(db);

        let mut db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        db.receive(&account(), &first).unwrap();
        assert!(db.list(&account(), "note").unwrap().is_empty());
        let mut restored = first.clone();
        restored.version = Uuid::new_v4().to_string();
        db.receive(&account(), &restored).unwrap();
        let row = db.get_record(&account(), "note", "n").unwrap().unwrap();
        db.put(&account(), "note", "n", json!({"id":"n","title":"new edit"}), row.revision).unwrap();
        let mut late_purge = purge;
        late_purge.data = json!({"id":"n"});
        db.receive(&account(), &late_purge).unwrap();
        assert!(db.conflicts(&account()).unwrap().is_empty());
        assert_eq!(db.pending(&account()).unwrap()[0].base_version, restored.version);
        assert_eq!(db.pending(&account()).unwrap()[0].data["title"], "new edit");
    }
    #[test]
    fn keeping_local_in_a_conflict_issues_a_fresh_token() {
        let (_dir, mut db) = setup();
        put(&mut db, &account(), "n");
        let first = db.pending(&account()).unwrap().remove(0);
        let mut remote = first.clone();
        remote.version = Uuid::new_v4().to_string();
        remote.data["title"] = json!("remote");
        db.receive(&account(), &remote).unwrap();
        db.resolve(&account(), "note", "n", false, &remote.version).unwrap();
        let chosen = db.pending(&account()).unwrap().remove(0);
        assert_ne!(chosen.version, first.version);
        assert_ne!(chosen.version, remote.version);
        assert_eq!(chosen.base_version, remote.version);
        assert_eq!(chosen.data, first.data);
        db.acknowledge(&account(), &first).unwrap();
        assert_eq!(db.pending(&account()).unwrap()[0].version, chosen.version);
    }
    #[test]
    fn remote_conflict_is_durable_and_both_resolutions_work() {
        let (dir, mut db) = setup();
        put(&mut db, &account(), "n");
        let mut remote = db.pending(&account()).unwrap().remove(0);
        remote.version = Uuid::new_v4().to_string();
        remote.data["title"] = json!("remote");
        db.receive(&account(), &remote).unwrap();
        assert_eq!(
            db.list(&account(), "note").unwrap()[0].data["title"],
            "original"
        );
        assert!(db.pending(&account()).unwrap().is_empty());
        drop(db);
        let mut db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        assert_eq!(db.conflicts(&account()).unwrap().len(), 1);
        db.resolve(&account(), "note", "n", false, &remote.version)
            .unwrap();
        assert_eq!(
            db.pending(&account()).unwrap()[0].base_version,
            remote.version
        );
        remote.version = Uuid::new_v4().to_string();
        db.receive(&account(), &remote).unwrap();
        db.resolve(&account(), "note", "n", true, &remote.version)
            .unwrap();
        assert_eq!(
            db.list(&account(), "note").unwrap()[0].data["title"],
            "remote"
        );
        assert!(db.pending(&account()).unwrap().is_empty());
    }
    #[test]
    fn account_deletion_is_a_sync_tombstone_and_music_never_enters_outbox() {
        let (_dir, mut db) = setup();
        let row = put(&mut db, &account(), "n");
        db.remove(&account(), "note", "n", row.revision).unwrap();
        assert!(db.list(&account(), "note").unwrap().is_empty());
        assert!(db.pending(&account()).unwrap()[0].deleted);
        db.put(&Scope::Shared, "track", "t", json!({"id":"t"}), 0)
            .unwrap();
        assert_eq!(db.pending(&account()).unwrap().len(), 1);
        assert!(db.pending(&Scope::Guest).unwrap().is_empty());
    }
    #[test]
    fn account_isolation_and_music_scope() {
        let (_dir, mut db) = setup();
        put(&mut db, &Scope::Guest, "same");
        put(&mut db, &Scope::Account("a".into()), "same");
        assert_eq!(
            db.list(&Scope::Account("b".into()), "note").unwrap().len(),
            0
        );
        assert_eq!(db.list(&Scope::Guest, "note").unwrap().len(), 1);
        assert!(db
            .put(
                &Scope::Account("a".into()),
                "playlist",
                "p",
                json!({"id":"p"}),
                0
            )
            .is_err());
        db.put(&Scope::Shared, "playlist", "p", json!({"id":"p"}), 0)
            .unwrap();
        assert_eq!(
            db.status(&Scope::Account("b".into()))
                .unwrap()
                .music_records,
            1
        );
        assert!(db.list(&Scope::Shared, "note").is_err());
    }
    #[test]
    fn stale_writes_and_delete_recreate_are_rejected() {
        let (_dir, mut db) = setup();
        let old = put(&mut db, &Scope::Guest, "n");
        assert!(db
            .put(&Scope::Guest, "note", "n", json!({"id":"n"}), 0)
            .is_err());
        db.remove(&Scope::Guest, "note", "n", old.revision).unwrap();
        let new = put(&mut db, &Scope::Guest, "n");
        assert!(new.revision > old.revision);
        assert!(db.remove(&Scope::Guest, "note", "n", old.revision).is_err());
    }
    #[test]
    fn concurrent_connections_detect_stale_revision() {
        let (dir, mut first) = setup();
        let record = put(&mut first, &Scope::Guest, "n");
        let mut second = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        second
            .put(
                &Scope::Guest,
                "note",
                "n",
                json!({"id":"n", "title":"new"}),
                record.revision,
            )
            .unwrap();
        assert!(first
            .put(
                &Scope::Guest,
                "note",
                "n",
                json!({"id":"n", "title":"stale"}),
                record.revision
            )
            .is_err());
        assert_eq!(
            first.list(&Scope::Guest, "note").unwrap()[0].data["title"],
            "new"
        );
    }
    #[test]
    fn backup_preserves_wal_data_without_moving_records() {
        let (dir, mut db) = setup();
        put(&mut db, &Scope::Guest, "n");
        let backup = db.backup(&dir.path().join("backups")).unwrap();
        let saved = Database::open(&backup).unwrap();
        assert_eq!(saved.list(&Scope::Guest, "note").unwrap().len(), 1);
        assert_eq!(db.list(&Scope::Guest, "note").unwrap().len(), 1);
    }
    #[test]
    fn persistence_and_validation() {
        let (dir, mut db) = setup();
        put(&mut db, &Scope::Guest, "n");
        assert!(db
            .put(&Scope::Guest, "note", "bad", json!({"id":"other"}), 0)
            .is_err());
        drop(db);
        let db = Database::open(&dir.path().join("test.sqlite3")).unwrap();
        assert_eq!(db.list(&Scope::Guest, "note").unwrap().len(), 1);
    }
    #[test]
    fn unsupported_schema_is_not_migrated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.sqlite3");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("CREATE TABLE original(value TEXT); INSERT INTO original VALUES ('keep'); PRAGMA user_version=9;").unwrap();
        drop(conn);
        assert!(Database::open(&path).is_err());
        let conn = Connection::open(path).unwrap();
        assert_eq!(
            conn.query_row("SELECT value FROM original", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "keep"
        );
    }
}

#[cfg(test)]
mod snapshot_restore_tests {
    use super::*;
    #[test]
    fn restore_replaces_records_and_keeps_revision_monotonic() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(&dir.path().join("live.sqlite3")).unwrap();
        let first = db
            .put(
                &Scope::Guest,
                "note",
                "n",
                serde_json::json!({"id":"n","title":"before"}),
                0,
            )
            .unwrap();
        let snapshot = db.backup(&dir.path().join("snapshots")).unwrap();
        db.put(
            &Scope::Guest,
            "note",
            "n",
            serde_json::json!({"id":"n","title":"after"}),
            first.revision,
        )
        .unwrap();
        db.put(
            &Scope::Guest,
            "note",
            "extra",
            serde_json::json!({"id":"extra"}),
            0,
        )
        .unwrap();
        let previous = db.status(&Scope::Guest).unwrap().revision;
        db.restore_snapshot(&snapshot).unwrap();
        let records = db.list(&Scope::Guest, "note").unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].data["title"], "before");
        assert!(records[0].revision > previous);
        assert!(db
            .put(
                &Scope::Guest,
                "note",
                "n",
                serde_json::json!({"id":"n"}),
                first.revision
            )
            .is_err());
    }
    #[test]
    fn restore_queues_the_saved_edit_and_rebuilds_conflict_from_the_current_server() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(&dir.path().join("live.sqlite3")).unwrap();
        let scope = Scope::Account("alice".into());
        let base = SyncRecord {
            kind: "note".into(),
            id: "n".into(),
            data: serde_json::json!({"id":"n","title":"base"}),
            revision: 0,
            base_version: String::new(),
            version: Uuid::new_v4().to_string(),
            deleted: false,
        };
        db.receive(&scope, &base).unwrap();
        let original = db.get_record(&scope, "note", "n").unwrap().unwrap();
        db.put(&scope, "note", "n", serde_json::json!({"id":"n","title":"saved edit"}), original.revision).unwrap();
        let mut old_remote = base.clone();
        old_remote.version = Uuid::new_v4().to_string();
        old_remote.data["title"] = serde_json::json!("historical conflict");
        db.receive(&scope, &old_remote).unwrap();
        assert_eq!(db.conflicts(&scope).unwrap()[0].version, old_remote.version);
        let snapshot = db.backup(&dir.path().join("snapshots")).unwrap();

        db.restore_snapshot(&snapshot).unwrap();
        db.receive(&scope, &base).unwrap();
        assert!(db.conflicts(&scope).unwrap().is_empty());
        let pending = db.pending(&scope).unwrap();
        assert_eq!(pending[0].base_version, base.version);
        assert_eq!(pending[0].data["title"], "saved edit");

        let mut current_remote = old_remote;
        current_remote.version = Uuid::new_v4().to_string();
        db.receive(&scope, &current_remote).unwrap();
        assert_eq!(db.conflicts(&scope).unwrap()[0].version, current_remote.version);
        assert!(db.pending(&scope).unwrap().is_empty());
    }
    #[test]
    fn corrupt_or_wrong_schema_snapshot_never_changes_live_data() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(&dir.path().join("live.sqlite3")).unwrap();
        db.put(
            &Scope::Guest,
            "note",
            "n",
            serde_json::json!({"id":"n","body":"keep"}),
            0,
        )
        .unwrap();
        let bad = dir.path().join("bad.sqlite3");
        std::fs::write(&bad, b"broken").unwrap();
        assert!(db.restore_snapshot(&bad).is_err());
        std::fs::remove_file(&bad).unwrap();
        let fake = Connection::open(&bad).unwrap();
        fake.execute_batch("PRAGMA user_version=2;CREATE TABLE unrelated(x);")
            .unwrap();
        drop(fake);
        assert!(db.restore_snapshot(&bad).is_err());
        assert_eq!(
            db.list(&Scope::Guest, "note").unwrap()[0].data["body"],
            "keep"
        );
    }
}

// Only call while the live DB has no open connections. Preserve DB/WAL/SHM together.
pub fn recover_closed_database(live: &Path, snapshot: &Path) -> Result<PathBuf> {
    let folder = live.parent().ok_or("복구 경로 오류")?;
    let stage = folder.join(format!("restore-{}.sqlite3", Uuid::new_v4()));
    struct StageFile(PathBuf);
    impl Drop for StageFile {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _stage_guard = StageFile(stage.clone());
    std::fs::copy(snapshot, &stage).map_err(|e| e.to_string())?;
    if let Err(e) = Database::check_snapshot(&stage) {
        let _ = std::fs::remove_file(&stage);
        return Err(e);
    }
    std::fs::OpenOptions::new()
        .write(true)
        .open(&stage)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())?;
    let marker = folder.join("restore-sync-paused");
    {
        use std::io::Write;
        let mut f = std::fs::File::create(marker).map_err(|e| e.to_string())?;
        f.write_all(b"paused").map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    let safe = folder
        .join("startup-recovery")
        .join(Uuid::new_v4().to_string());
    std::fs::create_dir_all(&safe).map_err(|e| e.to_string())?;
    let name = live
        .file_name()
        .ok_or("복구 파일명 오류")?
        .to_string_lossy();
    let mut moved = vec![];
    let result = (|| -> Result<()> {
        for suffix in ["", "-wal", "-shm"] {
            let original = folder.join(format!("{name}{suffix}"));
            if original.exists() {
                let dest = safe.join(format!("{name}{suffix}"));
                std::fs::rename(&original, &dest).map_err(|e| e.to_string())?;
                moved.push((original, dest));
            }
        }
        std::fs::rename(&stage, live).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(e) = result {
        let mut rollback = vec![];
        for (original, dest) in moved.iter().rev() {
            if let Err(error) = std::fs::rename(dest, original) {
                rollback.push(error.to_string());
            }
        }
        return Err(format!(
            "복구 적용 실패: {e}. 원본 보존 위치: {}. {}",
            safe.display(),
            rollback.join("; ")
        ));
    }
    Ok(safe)
}

#[cfg(test)]
mod optimization_recovery_tests {
    use super::*;
    #[test]
    fn closed_recovery_keeps_original_database_and_sidecars_and_holds_sync() {
        let dir = tempfile::tempdir().unwrap();
        let live = dir.path().join("archive-v2.sqlite3");
        let mut db = Database::open(&live).unwrap();
        db.put(
            &Scope::Guest,
            "note",
            "n",
            serde_json::json!({"id":"n","title":"saved"}),
            0,
        )
        .unwrap();
        let backup = db.backup(&dir.path().join("backups")).unwrap();
        drop(db);
        std::fs::write(&live, b"broken original").unwrap();
        std::fs::write(dir.path().join("archive-v2.sqlite3-wal"), b"old wal").unwrap();
        std::fs::write(dir.path().join("archive-v2.sqlite3-shm"), b"old shm").unwrap();
        let preserved = recover_closed_database(&live, &backup).unwrap();
        assert_eq!(
            std::fs::read(preserved.join("archive-v2.sqlite3")).unwrap(),
            b"broken original"
        );
        assert_eq!(
            std::fs::read(preserved.join("archive-v2.sqlite3-wal")).unwrap(),
            b"old wal"
        );
        assert!(dir.path().join("restore-sync-paused").exists());
        assert_eq!(
            Database::open(&live)
                .unwrap()
                .list(&Scope::Guest, "note")
                .unwrap()[0]
                .data["title"],
            "saved"
        );
    }
    #[test]
    fn invalid_startup_backup_never_moves_original() {
        let dir = tempfile::tempdir().unwrap();
        let live = dir.path().join("archive-v2.sqlite3");
        let backup = dir.path().join("bad.sqlite3");
        std::fs::write(&live, b"original").unwrap();
        std::fs::write(&backup, b"bad").unwrap();
        assert!(recover_closed_database(&live, &backup).is_err());
        assert_eq!(std::fs::read(&live).unwrap(), b"original");
        assert!(!dir.path().join("startup-recovery").exists());
    }
    #[test]
    fn indexed_lookup_obeys_kind_scope_and_tombstone() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(&dir.path().join("db.sqlite3")).unwrap();
        let r = db
            .put(
                &Scope::Guest,
                "note",
                "n",
                serde_json::json!({"id":"n","title":"one"}),
                0,
            )
            .unwrap();
        assert_eq!(
            db.get_record(&Scope::Guest, "note", "n")
                .unwrap()
                .unwrap()
                .revision,
            r.revision
        );
        assert!(db
            .get_record(&Scope::Account("other".into()), "note", "n")
            .unwrap()
            .is_none());
        assert!(db.get_record(&Scope::Shared, "note", "n").is_err());
        db.remove(&Scope::Guest, "note", "n", r.revision).unwrap();
        assert!(db.get_record(&Scope::Guest, "note", "n").unwrap().is_none());
    }
}

#[cfg(test)]
mod quarantine_tests {
 use super::*; use serde_json::json;
 #[test] fn persisted_originals_are_scoped_and_not_deleted_on_resolution() {
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("db.sqlite");
  let a=Scope::Account("a".into());let b=Scope::Account("b".into());let mut db=Database::open(&path).unwrap();
  let raw=json!({"bad":{"future":{"keep":true}}});db.sync_quarantine(&a,Some(&raw)).unwrap();drop(db);
  let mut db=Database::open(&path).unwrap();assert_eq!(db.sync_quarantine(&a,None).unwrap(),raw);
  assert_eq!(db.sync_quarantine(&b,None).unwrap(),json!({}));assert!(db.sync_quarantine(&Scope::Guest,None).is_err());
  assert!(db.sync_quarantine(&a,Some(&json!([]))).is_err());assert_eq!(db.sync_quarantine(&a,None).unwrap(),raw);
  db.sync_quarantine(&a,Some(&json!({}))).unwrap();
  let count:i64=db.conn.query_row("SELECT count(*) FROM sync_receive WHERE scope='account:a'",[],|r|r.get(0)).unwrap();assert_eq!(count,1);
 }
}

#[cfg(test)]
mod sync_delete_preservation_tests {
 use super::*; use serde_json::json;
 #[test] fn remote_tombstone_keeps_the_existing_body_and_unknown_fields() {
  let t=tempfile::tempdir().unwrap();let path=t.path().join("db.sqlite");let scope=Scope::Account("a".into());let mut db=Database::open(&path).unwrap();
  let original=json!({"id":"n","title":"keep","body":"original","future":{"keep":true}});
  let mut remote=SyncRecord{kind:"note".into(),id:"n".into(),data:original.clone(),revision:0,version:Uuid::new_v4().to_string(),base_version:String::new(),deleted:false};
  db.receive(&scope,&remote).unwrap();remote.deleted=true;remote.version=Uuid::new_v4().to_string();remote.data=json!({"id":"n"});db.receive(&scope,&remote).unwrap();drop(db);
  let db=Database::open(&path).unwrap();let data:String=db.conn.query_row("SELECT data FROM records WHERE scope='account:a' AND kind='note' AND id='n'",[],|r|r.get(0)).unwrap();assert_eq!(serde_json::from_str::<Value>(&data).unwrap(),original);
  assert_eq!(db.conn.query_row("SELECT tombstone FROM records WHERE id='n'",[],|r|r.get::<_,bool>(0)).unwrap(),true);
 }
 #[test] fn backup_restore_retains_quarantine_originals_without_activating_them() {
  let t=tempfile::tempdir().unwrap();let scope=Scope::Account("a".into());let mut source=Database::open(&t.path().join("source.sqlite")).unwrap();
  source.sync_quarantine(&scope,Some(&json!({"bad":{"future":true}}))).unwrap();let backup=source.backup(&t.path().join("backups")).unwrap();
  let mut target=Database::open(&t.path().join("target.sqlite")).unwrap();target.restore_snapshot(&backup).unwrap();
  assert_eq!(target.sync_quarantine(&scope,None).unwrap(),json!({}));
  assert_eq!(target.conn.query_row("SELECT count(*) FROM sync_receive",[],|r|r.get::<_,i64>(0)).unwrap(),1);
 }
}

#[cfg(test)]
mod local_settings_and_journal_tests {
 use super::*; use serde_json::json;
 #[test] fn unrecognized_settings_stay_local_but_journal_and_note_preferences_are_pending() {
  let t=tempfile::tempdir().unwrap();let mut db=Database::open(&t.path().join("db.sqlite")).unwrap();let scope=Scope::Account("a".into());
  db.put(&scope,"note_settings","obsolete-preferences",json!({"id":"obsolete-preferences","recordType":"obsolete_settings","widgets":["music"]}),0).unwrap();
  db.put(&scope,"note_settings","notes-preferences",json!({"id":"notes-preferences","sort":"title","layout":"list","descending":true}),0).unwrap();
  db.put(&scope,"journal","j",json!({"id":"j","title":"감상","kind":"영화","rating":5}),0).unwrap();
  let pending=db.pending(&scope).unwrap();assert_eq!(pending.len(),2);assert!(pending.iter().all(|p|p.id!="obsolete-preferences"));
  assert!(db.get_record(&scope,"note_settings","obsolete-preferences").unwrap().is_some());
 }
}
