use archive_core::{Database, Scope};
use serde_json::json;

// This integration target compiles the same public APIs used by the Tauri app.
#[test]
fn desktop_journal_seed_and_quarantine_apis_are_available_and_scoped() {
    assert_eq!(archive_core::DESKTOP_STORAGE_API_VERSION, 2);
    assert_eq!(archive_core::DESKTOP_STORAGE_SOURCE, env!("CARGO_MANIFEST_DIR"));
    eprintln!("Storage API {} from {}", archive_core::DESKTOP_STORAGE_API_VERSION, archive_core::DESKTOP_STORAGE_SOURCE);
    let temp = tempfile::tempdir().unwrap();
    let mut db = Database::open(&temp.path().join("public-api.sqlite3")).unwrap();
    let scope = Scope::Account("alice".into());
    let entries = vec![(json!({"id":"journal-api","title":"API","kind":"만화","rating":0}),
        "11111111-1111-4111-8111-111111111111".to_string())];
    assert_eq!(db.add_initial_journals(&scope,"api-test",&entries).unwrap(),1);
    assert_eq!(db.add_initial_journals(&scope,"api-test",&entries).unwrap(),0);
    let rejected = json!({"journal_bad":{"reason":"bad record","envelope":{"id":"bad"}}});
    assert_eq!(db.sync_quarantine(&scope,Some(&rejected)).unwrap(),rejected);
    assert_eq!(db.sync_quarantine(&scope,None).unwrap(),rejected);
    assert_eq!(db.sync_quarantine(&Scope::Account("bob".into()),None).unwrap(),json!({}));
    assert!(db.sync_quarantine(&Scope::Guest,None).is_err());
}

#[test]
fn music_history_projection_preserves_records_and_device_scope() {
    let temp=tempfile::tempdir().unwrap();let mut db=Database::open(&temp.path().join("music-history.sqlite3")).unwrap();
    db.put(&Scope::Shared,"play_history","one",json!({"id":"one","trackId":"song","playedAt":"2026-11-01T00:00:00.000Z"}),0).unwrap();
    db.put(&Scope::Shared,"play_history","two",json!({"id":"two","trackId":"song","playedAt":"2026-11-02T00:00:00.000Z"}),0).unwrap();
    db.put(&Scope::Shared,"play_history","old",json!({"id":"old","trackId":"song","playedAt":"November 3, 2026","unknown":{"keep":true}}),0).unwrap();
    let before=db.list(&Scope::Shared,"play_history").unwrap();let summary=db.music_history_summary(&Scope::Shared).unwrap();
    assert_eq!(summary["statistics"]["song"]["count"],2);assert_eq!(summary["legacy"].as_array().unwrap().len(),1);
    assert_eq!(db.list(&Scope::Shared,"play_history").unwrap().len(),before.len());assert!(db.music_history_summary(&Scope::Guest).is_err());
}
