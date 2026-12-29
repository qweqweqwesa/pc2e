fn reconnect(
    app: &tauri::AppHandle,
    owner: &str,
    action: &str,
    value: Option<&Value>,
) -> Result<(Vec<(String, String)>, Value), String> {
    let items = read_items(app, owner)?;
    let missing: Vec<_> = items
        .iter()
        .filter(|i| !is_remote(&i.source) && !Path::new(&i.source).is_file())
        .collect();
    let id = value.and_then(Value::as_str);
    let selected = id.and_then(|id| items.iter().find(|i| i.id == id && !is_remote(&i.source)));
    if action == "relink-file" {
        let item = selected.ok_or("다시 연결할 파일을 선택하세요.")?;
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(&item.title)
            .blocking_pick_file()
        else {
            return Ok((vec![], json!({"cancelled":true})));
        };
        let p = file
            .into_path()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if !p.is_file()
            || item.kind == "video" && !video_file(&p)
            || item.kind == "photo"
                && !p.extension().is_some_and(|e| {
                    ["jpg", "jpeg", "png", "webp", "gif"]
                        .contains(&e.to_string_lossy().to_lowercase().as_str())
                })
        {
            return Err("동일한 유형의 미디어 파일을 선택하세요.".into());
        }
        let old = crate::media_store::progress(
            &crate::media_store::open(&directory(app)?)?,
            owner,
            &item.id,
        )?;
        if !old.fingerprint.is_empty() && fingerprint(&p.to_string_lossy())? != old.fingerprint {
            return Err(
                "기존 영상의 크기·앞뒤 내용과 일치하지 않습니다. 올바른 원본을 선택하세요.".into(),
            );
        }
        return Ok((
            vec![(item.id.clone(), p.to_string_lossy().into())],
            json!({"linked":1,"ambiguous":0}),
        ));
    }
    let Some(folder) = app.dialog().file().blocking_pick_folder() else {
        return Ok((vec![], json!({"cancelled":true})));
    };
    let folder = folder
        .into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let db = crate::media_store::open(&directory(app)?)?;
    let mut changes = vec![];
    let mut ambiguous = 0;
    let mut scanned = 0;
    let mut limited = false;
    if action == "relink-folder" {
        let item = selected.ok_or("다시 연결할 폴더의 파일을 선택하세요.")?;
        let old = Path::new(&item.source).parent().ok_or("이전 폴더 오류")?;
        for i in &missing {
            let Ok(relative) = Path::new(&i.source).strip_prefix(old) else {
                continue;
            };
            if relative
                .components()
                .any(|c| !matches!(c, std::path::Component::Normal(_)))
            {
                continue;
            }
            let Ok(p) = folder.join(relative).canonicalize() else {
                continue;
            };
            if !p.starts_with(&folder) || !p.is_file() {
                continue;
            }
            let record = crate::media_store::progress(&db, owner, &i.id)?;
            if !record.fingerprint.is_empty()
                && fingerprint(&p.to_string_lossy())? != record.fingerprint
            {
                continue;
            }
            changes.push((i.id.clone(), p.to_string_lossy().into()));
        }
    } else {
        let mut candidates: HashMap<String, Vec<PathBuf>> = HashMap::new();
        let mut wanted: HashMap<String, Vec<&Item>> = HashMap::new();
        for i in &missing {
            if let Some(n) = Path::new(&i.source).file_name() {
                wanted
                    .entry(n.to_string_lossy().to_lowercase())
                    .or_default()
                    .push(i);
            }
        }
        let mut dirs = vec![(folder.clone(), 0usize)];
        while let Some((dir, depth)) = dirs.pop() {
            let Ok(entries) = fs::read_dir(dir) else {
                limited = true;
                continue;
            };
            for entry in entries {
                let Ok(entry) = entry else {
                    limited = true;
                    continue;
                };
                scanned += 1;
                if scanned > 50000 {
                    limited = true;
                    break;
                }
                let Ok(t) = entry.file_type() else {
                    limited = true;
                    continue;
                };
                if t.is_symlink() {
                    continue;
                }
                if t.is_dir() {
                    if depth < 32 {
                        dirs.push((entry.path(), depth + 1));
                    } else {
                        limited = true;
                    }
                    continue;
                }
                if !t.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if wanted.contains_key(&name) {
                    let Ok(p) = entry.path().canonicalize() else {
                        continue;
                    };
                    if p.starts_with(&folder) {
                        let c = candidates.entry(name).or_default();
                        if c.len() < 64 {
                            c.push(p);
                        } else {
                            limited = true;
                        }
                    }
                }
            }
            if scanned > 50000 {
                break;
            }
        }
        for i in &missing {
            let Some(name) = Path::new(&i.source).file_name() else {
                continue;
            };
            let Some(options) = candidates.get(&name.to_string_lossy().to_lowercase()) else {
                continue;
            };
            let record = crate::media_store::progress(&db, owner, &i.id)?;
            let valid: Vec<_> = options
                .iter()
                .filter(|p| {
                    record.fingerprint.is_empty()
                        || fingerprint(&p.to_string_lossy()).is_ok_and(|f| f == record.fingerprint)
                })
                .collect();
            if valid.len() == 1 && !limited {
                changes.push((i.id.clone(), valid[0].to_string_lossy().into()));
            } else if !valid.is_empty() {
                ambiguous += 1;
            }
        }
    }
    let linked = changes.len();
    Ok((
        changes,
        json!({"linked":linked,"ambiguous":ambiguous,"scanned":scanned,"limited":limited,"remaining":missing.len().saturating_sub(linked)}),
    ))
}
