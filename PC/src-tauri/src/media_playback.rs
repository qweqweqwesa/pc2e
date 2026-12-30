impl Runtime {
    fn snapshot(&self) -> Value {
        let mut out = self
            .engine
            .as_ref()
            .filter(|e| !e.closed)
            .map(|e| e.snapshot())
            .unwrap_or(json!({"active":false}));
        out["active"] =
            json!(self.current.is_some() && self.engine.as_ref().is_some_and(|e| !e.closed));
        if self.current.is_some() && self.engine.as_ref().is_some_and(|e| !e.loaded && !e.closed) {
            out["loading"] = json!(true);
            out["time-pos"] = json!(self.resumed.to_string());
            out["duration"] = json!("0");
            out["tracks"] = json!([]);
            if let Some(i) = self
                .playlist
                .iter()
                .find(|i| Some(i.id.as_str()) == self.current.as_deref())
            {
                out["media-title"] = json!(i.title);
            }
        }
        out["current"] = json!(self.current);
        out["preferences"] = json!(self.preferences);
        out["resumedFrom"] = json!(self.resumed);
        out["playlist"] = json!(self
            .playlist
            .iter()
            .map(|i| json!({"id":i.id,"title":i.title,"available":self.availability.get(&i.id)}))
            .collect::<Vec<_>>());
        let engine_error = self
            .engine
            .as_ref()
            .and_then(|e| e.error.as_deref())
            .unwrap_or("");
        out["playbackError"] = json!(if !engine_error.is_empty() {
            engine_error
        } else {
            &self.warning
        });
        out
    }
}
fn numeric(e: &Engine, key: &str) -> f64 {
    e.property(key)
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite())
        .unwrap_or(0.)
}
fn fingerprint(source: &str) -> Result<String, String> {
    if is_remote(source) {
        return Ok(format!("{:x}", Sha256::digest(source.as_bytes())));
    }
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(source).map_err(|_| {
        "원본 파일을 찾을 수 없습니다. 외장 드라이브를 연결하거나 파일을 다시 연결하세요."
    })?;
    let before = f.metadata().map_err(|e| e.to_string())?;
    let size = before.len();
    let mut hash = Sha256::new();
    hash.update(size.to_le_bytes());
    let mut buf = vec![0; 65536];
    let n = size.min(65536) as usize;
    f.read_exact(&mut buf[..n]).map_err(|e| e.to_string())?;
    hash.update(&buf[..n]);
    if size > 65536 {
        f.seek(SeekFrom::Start(size.saturating_sub(65536)))
            .map_err(|e| e.to_string())?;
        f.read_exact(&mut buf).map_err(|e| e.to_string())?;
        hash.update(&buf);
    }
    let after = f.metadata().map_err(|e| e.to_string())?;
    if after.len() != size || before.modified().ok() != after.modified().ok() {
        return Err("파일이 읽는 동안 변경되었습니다.".into());
    }
    Ok(format!("{:x}", hash.finalize()))
}
fn make_queue(items: &[Item], id: &str, folder: bool) -> Vec<Item> {
    let Some(current) = items.iter().find(|i| i.id == id) else {
        return vec![];
    };
    let mut queue: Vec<_> = items
        .iter()
        .filter(|i| {
            i.kind == "video" && (i.id == id || folder && same_folder(&i.source, &current.source))
        })
        .cloned()
        .collect();
    queue.sort_by(|a, b| natural(&a.title, &b.title).then(a.id.cmp(&b.id)));
    queue
}
fn apply_subtitles(e: &Engine, p: &Preferences) -> Result<(), String> {
    for (k, v) in [
        ("sub-scale", p.sub_scale.to_string()),
        ("sub-pos", p.sub_pos.to_string()),
        ("sub-codepage", p.sub_codepage.clone()),
        (
            "sub-ass-override",
            if p.force_style { "force" } else { "scale" }.into(),
        ),
    ] {
        e.run(&["set".into(), k.into(), v])?;
    }
    Ok(())
}
fn checkpoint(app: &tauri::AppHandle, r: &mut Runtime, force: bool) -> Result<(), String> {
    if !force
        && r.checkpoint
            .is_some_and(|t| t.elapsed() < std::time::Duration::from_secs(5))
    {
        return Ok(());
    }
    let Some(id) = r.current.as_ref() else {
        return Ok(());
    };
    let Some(e) = r.engine.as_mut() else {
        return Ok(());
    };
    if !e.loaded {
        return Ok(());
    }
    e.events();
    let p = Progress {
        position: e.last_position,
        duration: e.duration,
        fingerprint: r.fingerprint.clone(),
        completed: e.eof(),
        sub_delay: numeric(e, "sub-delay").clamp(-600., 600.),
        updated_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    };
    r.checkpoint = Some(Instant::now());
    crate::media_store::put_progress(
        &crate::media_store::open(&directory(app)?)?,
        &r.owner,
        id,
        &p,
    )
}
fn open_item(
    app: &tauri::AppHandle,
    r: &mut Runtime,
    item: &Item,
    restart: bool,
    keep: Option<f64>,
    software: bool,
) -> Result<(), String> {
    if !is_remote(&item.source) && !Path::new(&item.source).is_file() {
        r.availability.insert(item.id.clone(), false);
        return Err("원본 파일을 찾을 수 없습니다. 외장 드라이브를 연결하거나 ‘파일 다시 연결’을 사용하세요.".into());
    }
    let identity = fingerprint(&item.source)?;
    checkpoint(app, r, true)?;
    let record = crate::media_store::progress(
            &crate::media_store::open(&directory(app)?)?,
            &r.owner,
            &item.id,
        )?;
    let start = keep.unwrap_or(if restart {
        0.
    } else {
        record.start(&identity, r.preferences.resume)
    });
    if r.engine.is_none() {
        r.engine = Some(unsafe { Engine::load(&engine_path(app)?)? });
    }
    let e = r.engine.as_mut().unwrap();
    e.events();
    if e.closed {
        r.engine = Some(unsafe { Engine::load(&engine_path(app)?)? });
    }
    let e = r.engine.as_mut().unwrap();
    apply_subtitles(e, &r.preferences)?;
    for (k, v) in [
        (
            "hwdec",
            if software {
                "no".to_string()
            } else {
                "auto".into()
            },
        ),
        ("start", start.to_string()),
        (
            "sub-delay",
            if identity == record.fingerprint {
                record.sub_delay.to_string()
            } else {
                "0".into()
            },
        ),
        ("force-window", "yes".into()),
    ] {
        e.run(&["set".into(), k.into(), v])?;
    }
    if r.current.as_deref() != Some(item.id.as_str()) {
        for track in ["aid", "sid"] {
            e.run(&["set".into(), track.into(), "auto".into()])?;
        }
    }
    e.error = None;
    e.loaded = false;
    e.ended = false;
    e.handled_end = false;
    e.stopped = false;
    e.next_request = 0;
    e.last_position = start;
    e.duration = 0.;
    let load = vec!["loadfile".into(), item.source.clone(), "replace".into()];
    e.run(&load)?;
    e.run(&["set".into(), "pause".into(), "no".into()])?;
    r.current = Some(item.id.clone());
    r.fingerprint = identity;
    r.checkpoint = Some(Instant::now());
    r.resumed = start;
    r.warning.clear();
    r.availability.insert(item.id.clone(), true);
    Ok(())
}
fn advance(app: &tauri::AppHandle, r: &mut Runtime, delta: i8) -> Result<(), String> {
    let index = r
        .playlist
        .iter()
        .position(|i| Some(i.id.as_str()) == r.current.as_deref())
        .ok_or("대기열에 현재 영상이 없습니다.")?;
    let mut next = index as isize + delta as isize;
    let mut skipped = 0;
    while next >= 0 && (next as usize) < r.playlist.len() {
        let item = r.playlist[next as usize].clone();
        if !is_remote(&item.source) && !Path::new(&item.source).is_file() {
            r.availability.insert(item.id.clone(), false);
            skipped += 1;
            next += delta as isize;
            continue;
        }
        open_item(app, r, &item, false, None, false)?;
        if skipped > 0 {
            r.warning = format!("누락된 영상 {skipped}개를 건너뛰었습니다.");
        }
        return Ok(());
    }
    if skipped > 0 {
        r.warning = format!("누락된 영상 {skipped}개를 건너뛰었으며 다음 영상이 없습니다.");
    } else {
        r.warning = "대기열의 끝입니다.".into();
    }
    Ok(())
}
fn pump(app: &tauri::AppHandle, r: &mut Runtime) -> Result<(), String> {
    if r.current.is_some()
        && app
            .state::<crate::core::CoreState>()
            .media_owner(&r.session)
            .ok()
            .as_deref()
            != Some(r.owner.as_str())
    {
        let saved = checkpoint(app, r, true);
        r.engine.take();
        r.current = None;
        r.playlist.clear();
        r.owner.clear();
        saved?;
        return Ok(());
    }

    let Some(e) = r.engine.as_mut() else {
        return Ok(());
    };
    e.events();
    let closed = e.closed;
    let stopped = e.stopped;
    let request = e.next_request;
    e.next_request = 0;
    let eof = e.eof();
    if !eof {
        e.handled_end = false;
    }
    let ended = eof && !e.handled_end;
    let paused = e.property("pause").as_str() == Some("yes");
    let force = paused && r.was_paused != Some(true);
    r.was_paused = Some(paused);
    if closed || stopped {
        checkpoint(app, r, true)?;
        r.current = None;
        if closed {
            r.engine.take();
        } else if let Some(e) = r.engine.as_ref() {
            let _ = e.run(&["set".into(), "force-window".into(), "no".into()]);
        }
        return Ok(());
    }
    if request != 0 {
        advance(app, r, request)?;
        return Ok(());
    }
    if ended {
        checkpoint(app, r, true)?;
        if let Some(e) = r.engine.as_mut() {
            e.handled_end = true;
        }
        if r.preferences.auto_next {
            advance(app, r, 1)?;
        }
        return Ok(());
    }
    checkpoint(app, r, force)
}
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // The optional playback database opens on use, so its failure does not block notes/music startup.
    let handle = app.handle().clone();
    std::thread::Builder::new()
        .name("archive-video".into())
        .spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            if handle.get_window("main").is_none() {
                break;
            }
            if let Some(state) = handle.try_state::<MediaState>() {
                if let Ok(mut r) = state.0.try_lock() {
                    if let Err(e) = pump(&handle, &mut r) {
                        r.warning = e;
                    }
                }
            }
        })?;
    Ok(())
}
fn scan_folder(folder: &Path) -> Result<Vec<Item>, String> {
    let folder = folder.canonicalize().map_err(|e| e.to_string())?;
    let mut items = vec![];
    let mut examined = 0;
    for entry in fs::read_dir(&folder).map_err(|e| e.to_string())? {
        examined += 1;
        if examined > 20000 {
            return Err("폴더 항목이 2만 개를 넘습니다. 작은 폴더로 나누어 추가하세요.".into());
        }
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map_err(|e| e.to_string())?.is_file() || !video_file(&entry.path()) {
            continue;
        }
        let p = entry.path().canonicalize().map_err(|e| e.to_string())?;
        if !p.starts_with(&folder) {
            continue;
        }
        items.push(Item {
            id: uuid::Uuid::new_v4().to_string(),
            title: entry.file_name().to_string_lossy().into(),
            source: p.to_string_lossy().into(),
            kind: "video".into(),
            original_url: None,
        });
        if items.len() > 2000 {
            return Err("폴더의 영상은 한 번에 2천 개까지 추가합니다.".into());
        }
    }
    Ok(items)
}
