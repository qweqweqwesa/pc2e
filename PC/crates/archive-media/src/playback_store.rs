use crate::player::{Preferences, Progress};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};
use std::path::Path;
pub fn open(dir: &Path) -> Result<Connection, String> {
    let db = Connection::open(dir.join("player.sqlite3")).map_err(|e| e.to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS playback(owner TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(owner,id));").map_err(|e|e.to_string())?;
    Ok(db)
}
fn read<T: DeserializeOwned + Default>(
    db: &Connection,
    owner: &str,
    id: &str,
) -> Result<T, String> {
    let text: Option<String> = db
        .query_row(
            "SELECT data FROM playback WHERE owner=?1 AND id=?2",
            params![owner, id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match text {
        None => Ok(T::default()),
        Some(s) if s.len() < 16384 => serde_json::from_str(&s).map_err(|e| e.to_string()),
        _ => Err("재생 기록 크기 오류".into()),
    }
}
fn write<T: Serialize>(db: &Connection, owner: &str, id: &str, value: &T) -> Result<(), String> {
    let text = serde_json::to_string(value).map_err(|e| e.to_string())?;
    db.execute("INSERT INTO playback(owner,id,data) VALUES(?1,?2,?3) ON CONFLICT(owner,id) DO UPDATE SET data=excluded.data",params![owner,id,text]).map_err(|e|e.to_string())?;
    Ok(())
}
pub fn preferences(db: &Connection, owner: &str) -> Result<Preferences, String> {
    let p: Preferences = read(db, owner, "settings")?;
    p.validate()?;
    Ok(p)
}
pub fn put_preferences(db: &Connection, owner: &str, p: &Preferences) -> Result<(), String> {
    p.validate()?;
    write(db, owner, "settings", p)
}
pub fn progress(db: &Connection, owner: &str, id: &str) -> Result<Progress, String> {
    let p: Progress = read(db, owner, &format!("file:{id}"))?;
    p.validate()?;
    Ok(p)
}
pub fn put_progress(db: &Connection, owner: &str, id: &str, p: &Progress) -> Result<(), String> {
    p.validate()?;
    write(db, owner, &format!("file:{id}"), p)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_and_progress_survive_reopen_and_stay_owner_scoped() {
        let dir = tempfile::tempdir().unwrap();
        {
            let db = open(dir.path()).unwrap();
            let p = Progress {
                position: 42.,
                duration: 120.,
                fingerprint: "same".into(),
                sub_delay: 0.3,
                ..Default::default()
            };
            put_progress(&db, "account:a", "movie", &p).unwrap();
            let mut prefs = Preferences::default();
            prefs.sub_codepage = "+cp949".into();
            put_preferences(&db, "account:a", &prefs).unwrap();
        }
        let db = open(dir.path()).unwrap();
        assert_eq!(progress(&db, "account:a", "movie").unwrap().position, 42.);
        assert_eq!(progress(&db, "account:b", "movie").unwrap().position, 0.);
        assert_eq!(progress(&db, "guest", "movie").unwrap().position, 0.);
        assert_eq!(
            preferences(&db, "account:a").unwrap().sub_codepage,
            "+cp949"
        );
        assert_eq!(preferences(&db, "account:b").unwrap().sub_codepage, "auto");
    }
    #[test]
    fn bad_setting_does_not_overwrite_valid_state_and_corrupt_data_is_not_reset() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(dir.path()).unwrap();
        let mut p = Preferences::default();
        put_preferences(&db, "guest", &p).unwrap();
        p.sub_scale = 30.;
        assert!(put_preferences(&db, "guest", &p).is_err());
        assert_eq!(preferences(&db, "guest").unwrap().sub_scale, 1.);
        db.execute("UPDATE playback SET data='broken' WHERE owner='guest'", [])
            .unwrap();
        assert!(preferences(&db, "guest").is_err());
        let text: String = db
            .query_row("SELECT data FROM playback WHERE owner='guest'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(text, "broken");
    }
    #[test]
    fn independent_files_are_not_lost_and_completed_video_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(dir.path()).unwrap();
        for n in 0..20 {
            put_progress(
                &db,
                "a",
                &n.to_string(),
                &Progress {
                    position: 50.,
                    duration: 100.,
                    fingerprint: "id".into(),
                    completed: n == 0,
                    ..Default::default()
                },
            )
            .unwrap();
        }
        assert_eq!(progress(&db, "a", "0").unwrap().start("id", true), 0.);
        assert_eq!(progress(&db, "a", "19").unwrap().start("id", true), 50.);
        assert_eq!(
            progress(&db, "a", "19").unwrap().start("new-file", true),
            0.
        );
    }
}
