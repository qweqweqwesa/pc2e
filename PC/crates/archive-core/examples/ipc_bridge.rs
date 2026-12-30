// Test harness only: exercises the actual SQLite library without a platform WebView.
use archive_core::{Database, Scope};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
fn main() {
    let path = std::env::args().nth(1).expect("test DB path");
    let mut db = Database::open(std::path::Path::new(&path)).unwrap();
    for line in io::stdin().lock().lines() {
        let line = line.unwrap();
        let request: Value = serde_json::from_str(&line).unwrap();
        let args = &request["args"];
        let result = (|| -> Result<Value, String> {
            let kind = args["kind"].as_str().unwrap_or("note");
            let scope = if matches!(
                kind,
                "track" | "playlist" | "music_favorite" | "play_history"
            ) {
                Scope::Shared
            } else {
                Scope::Guest
            };
            let id = args["id"].as_str().unwrap_or("");
            match request["command"].as_str().unwrap_or("") {
                "core_list" => Ok(serde_json::to_value(db.list(&scope, kind)?).unwrap()),
                "core_put" => Ok(serde_json::to_value(db.put(
                    &scope,
                    kind,
                    id,
                    args["data"].clone(),
                    args["expectedRevision"].as_i64().unwrap_or(0),
                )?)
                .unwrap()),
                "core_patch" => Ok(serde_json::to_value(db.patch(
                    &scope,
                    kind,
                    id,
                    args["changes"].clone(),
                    args["expected"].clone(),
                )?)
                .unwrap()),
                "core_remove" => {
                    db.remove(
                        &scope,
                        kind,
                        id,
                        args["expectedRevision"].as_i64().unwrap_or(0),
                    )?;
                    Ok(Value::Null)
                }
                "core_status" => Ok(serde_json::to_value(db.status(&Scope::Guest)?).unwrap()),
                "core_private_checkpoint" => {
                    db.private_checkpoint()?;
                    Ok(Value::Null)
                }
                _ => Err("unsupported harness command".into()),
            }
        })();
        let value = match result {
            Ok(v) => json!({"id":request["id"],"result":v}),
            Err(e) => json!({"id":request["id"],"error":e}),
        };
        println!("{}", value);
        io::stdout().flush().unwrap();
    }
}
