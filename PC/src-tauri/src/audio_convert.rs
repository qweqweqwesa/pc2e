//! One conversion at a time. Originals are read only; output is published without overwrite.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    id: String,
    running: bool,
    seconds: f64,
    stage: String,
    path: Option<String>,
    error: Option<String>,
}
struct Job {
    session: String,
    cancel: Arc<AtomicBool>,
    status: Arc<Mutex<Status>>,
}
#[derive(Default)]
pub struct ConvertState(Mutex<Option<Job>>);
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    format: String,
    bitrate: u32,
    sample_rate: u32,
    channels: u8,
    bit_depth: u8,
}
fn check(w: &tauri::Window, session: &str) -> Result<(), String> {
    if w.label() != "main" {
        return Err("기본 창에서 변환하세요.".into());
    }
    w.state::<crate::core::CoreState>()
        .check_music_session(session)
}
#[tauri::command]
pub fn music_convert_status(
    window: tauri::Window,
    session: String,
    cancel: bool,
) -> Result<Value, String> {
    check(&window, &session)?;
    let state = window.state::<ConvertState>();
    let s = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(j) = s.as_ref() {
        if j.session != session {
            return Err("이전 세션에서 시작한 변환입니다.".into());
        }
        if cancel {
            j.cancel.store(true, Ordering::SeqCst);
        }
        return serde_json::to_value(j.status.lock().map_err(|e| e.to_string())?.clone())
            .map_err(|e| e.to_string());
    }
    Ok(Value::Null)
}
#[tauri::command]
pub async fn music_convert_start(
    window: tauri::Window,
    session: String,
    track_id: String,
    settings: Settings,
) -> Result<Value, String> {
    check(&window, &session)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !["mp3", "m4a", "flac", "wav", "ogg"].contains(&settings.format.as_str())
            || ![64, 96, 128, 192, 256, 320].contains(&settings.bitrate)
            || ![0, 44100, 48000, 88200, 96000, 192000].contains(&settings.sample_rate)
            || settings.channels > 2
            || ![16, 24, 32].contains(&settings.bit_depth)
            || settings.format == "flac" && settings.bit_depth == 32
            || settings.format == "mp3" && settings.sample_rate > 48000
        {
            return Err(
                "변환 설정을 확인하세요. MP3는 48kHz 이하, FLAC은 16/24bit를 지원합니다.".into(),
            );
        }
        let core = app.state::<crate::core::CoreState>();
        let record = core.music_record(&session, &track_id)?;
        if record.data.get("removedAt").is_some() {
            return Err("제거된 곡입니다.".into());
        }
        let source = crate::music_offline::path(&app, &record.data)
            .or_else(|_| crate::music::managed_path(&app, &session, &track_id))?;
        let engine = crate::bundled_media::file(&app, "ffmpeg/ffmpeg.exe")?;
        {
            let state = app.state::<ConvertState>();
            let j = state.0.lock().map_err(|e| e.to_string())?;
            if j.as_ref()
                .is_some_and(|j| j.status.lock().map(|s| s.running).unwrap_or(true))
            {
                return Err("진행 중인 변환을 끝내거나 취소하세요.".into());
            }
        }
        let stem = archive_media::safe_component(
            record.data["name"].as_str().unwrap_or("converted"),
            "converted",
        );
        let Some(p) = app
            .dialog()
            .file()
            .set_title("변환한 음악을 새 파일로 저장")
            .set_file_name(format!("{stem}-converted.{}", settings.format))
            .add_filter("오디오", &[settings.format.as_str()])
            .blocking_save_file()
        else {
            return Ok(Value::Null);
        };
        let mut dest = p.into_path().map_err(|e| e.to_string())?;
        if dest.extension().is_none() {
            dest.set_extension(&settings.format);
        }
        if !dest
            .extension()
            .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(&settings.format))
            || dest.exists()
        {
            return Err(
                "설정에 맞는 확장자의 새 파일명을 선택하세요. 기존 파일은 덮어쓰지 않습니다."
                    .into(),
            );
        }
        core.check_music_session(&session)?;
        let status = Arc::new(Mutex::new(Status {
            id: uuid::Uuid::new_v4().to_string(),
            running: true,
            seconds: 0.,
            stage: "변환 준비".into(),
            path: None,
            error: None,
        }));
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let state = app.state::<ConvertState>();
            let mut j = state.0.lock().map_err(|e| e.to_string())?;
            if j.as_ref()
                .is_some_and(|j| j.status.lock().map(|s| s.running).unwrap_or(true))
            {
                return Err("다른 변환이 시작되었습니다.".into());
            }
            *j = Some(Job {
                session: session.clone(),
                cancel: cancel.clone(),
                status: status.clone(),
            });
        }
        let initial = serde_json::to_value(status.lock().map_err(|e| e.to_string())?.clone())
            .map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let result = (|| -> Result<String, String> {
                let before = archive_audio::fingerprint(&source)?;
                let sample_rate = if settings.sample_rate > 0 {
                    settings.sample_rate
                } else {
                    archive_audio::inspect(&source)?["sampleRate"]
                        .as_u64()
                        .ok_or("원본 샘플레이트를 읽지 못했습니다.")? as u32
                };
                if settings.format == "mp3" && sample_rate > 48000 {
                    return Err("MP3는 샘플레이트를 48kHz 이하로 선택하세요.".into());
                }
                let temp = tempfile::Builder::new()
                    .prefix(".archive-convert-")
                    .suffix(&format!(".{}", settings.format))
                    .tempfile_in(dest.parent().ok_or("저장 위치 오류")?)
                    .map_err(|e| e.to_string())?;
                let mut cmd = Command::new(&engine);
                cmd.current_dir(engine.parent().ok_or("엔진 경로 오류")?)
                    .args(archive_audio::convert::arguments(
                        &source,
                        temp.path(),
                        &settings.format,
                        settings.bitrate,
                        sample_rate,
                        settings.channels,
                        settings.bit_depth,
                    )?)
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x08000000);
                }
                let mut child = cmd
                    .spawn()
                    .map_err(|e| format!("변환 엔진 실행 실패: {e}"))?;
                let out = child.stdout.take().unwrap();
                let err = child.stderr.take().unwrap();
                let progress = status.clone();
                let stdout = std::thread::spawn(move || {
                    for line in BufReader::new(out).lines().map_while(Result::ok) {
                        if let Some(v) = line
                            .strip_prefix("out_time_us=")
                            .and_then(|s| s.parse::<f64>().ok())
                            .filter(|n| n.is_finite() && *n >= 0.)
                        {
                            if let Ok(mut s) = progress.lock() {
                                s.seconds = v / 1000000.;
                                s.stage = "변환 중".into();
                            }
                        }
                    }
                });
                let stderr = std::thread::spawn(move || {
                    let mut r = err;
                    let mut tail = Vec::new();
                    let mut b = [0; 8192];
                    while let Ok(n) = r.read(&mut b) {
                        if n == 0 {
                            break;
                        }
                        tail.extend_from_slice(&b[..n]);
                        if tail.len() > 65536 {
                            tail.drain(..tail.len() - 65536);
                        }
                    }
                    String::from_utf8_lossy(&tail).to_string()
                });
                let start = Instant::now();
                let finished = loop {
                    if cancel.load(Ordering::SeqCst)
                        || start.elapsed() > Duration::from_secs(4 * 3600)
                    {
                        let _ = child.kill();
                        let _ = child.wait();
                        break Err("변환 취소·제한 시간 초과".to_string());
                    }
                    match child.try_wait() {
                        Ok(Some(s)) => break Ok(s),
                        Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                        Err(e) => {
                            let _ = child.kill();
                            let _ = child.wait();
                            break Err(e.to_string());
                        }
                    }
                };
                let _ = stdout.join();
                let errors = stderr.join().unwrap_or_default();
                let finished = finished?;
                if !finished.success() {
                    return Err(format!(
                        "변환 실패: {}",
                        errors.chars().take(4000).collect::<String>()
                    ));
                }
                if cancel.load(Ordering::SeqCst) {
                    return Err("변환을 취소했습니다.".into());
                }
                if archive_audio::fingerprint(&source)? != before {
                    return Err("변환 중 원본이 변경되었습니다. 결과를 저장하지 않았습니다.".into());
                }
                app.state::<crate::core::CoreState>()
                    .check_music_session(&session)?;
                archive_audio::inspect(temp.path())?;
                if cancel.load(Ordering::SeqCst) {
                    return Err("변환을 취소했습니다.".into());
                }
                temp.as_file().sync_all().map_err(|e| e.to_string())?;
                temp.persist_noclobber(&dest)
                    .map_err(|e| e.error.to_string())?;
                Ok(dest.to_string_lossy().to_string())
            })();
            if let Ok(mut s) = status.lock() {
                s.running = false;
                match result {
                    Ok(p) => {
                        s.stage = "완료".into();
                        s.path = Some(p);
                    }
                    Err(e) => {
                        s.stage = "중단".into();
                        s.error = Some(e);
                    }
                }
            };
        });
        Ok(initial)
    })
    .await
    .map_err(|e| e.to_string())?
}
pub fn closing(app: &tauri::AppHandle) -> bool {
    if let Some(state) = app.try_state::<ConvertState>() {
        if let Ok(j) = state.0.lock() {
            if let Some(j) = j.as_ref() {
                if j.status.lock().map(|s| s.running).unwrap_or(false) {
                    j.cancel.store(true, Ordering::SeqCst);
                    let _ = app.emit(
                        "audio:conversion-closing",
                        "음악 변환을 취소하고 있습니다. 잠시 후 다시 닫으세요.",
                    );
                    return true;
                }
            }
        }
    }
    false
}
