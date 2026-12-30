//! Local libmpv client. Rendering/decoding stays native; the UI never receives video frames.
use archive_media::player::{is_remote, natural, same_folder, video_file, Preferences, Progress};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
#[derive(Default)]
pub struct MediaState(Mutex<Runtime>);
#[derive(Default)]
struct Runtime {
    current: Option<String>,
    owner: String,
    session: String,
    engine: Option<Engine>,
    preferences: Preferences,
    playlist: Vec<Item>,
    fingerprint: String,
    checkpoint: Option<Instant>,
    warning: String,
    resumed: f64,
    was_paused: Option<bool>,
    availability: HashMap<String, bool>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    id: String,
    title: String,
    source: String,
    kind: String,
    #[serde(default)]
    original_url: Option<String>,
}
#[repr(C)]
struct Event {
    id: c_int,
    error: c_int,
    userdata: u64,
    data: *mut c_void,
}
#[repr(C)]
struct EndFile {
    reason: c_int,
    error: c_int,
}
struct Engine {
    _library: libloading::Library,
    handle: *mut c_void,
    command: unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int,
    get: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char,
    free: unsafe extern "C" fn(*mut c_void),
    destroy: unsafe extern "C" fn(*mut c_void),
    wait: unsafe extern "C" fn(*mut c_void, f64) -> *const Event,
    closed: bool,
    error: Option<String>,
    last_position: f64,
    compatibility_output: bool,
    fallback_configured: bool,
    loaded: bool,
    ended: bool,
    handled_end: bool,
    stopped: bool,
    next_request: i8,
    duration: f64,
}
// libmpv's client API is thread safe. MediaState also serializes access and destruction.
unsafe impl Send for Engine {}
impl Drop for Engine {
    fn drop(&mut self) {
        unsafe { (self.destroy)(self.handle) };
    }
}
impl Engine {
    #[cfg(windows)]
    unsafe fn load(path: &Path) -> Result<Self, String> {
        let mut errors = Vec::new();
        for mode in 0..3 {
            match Self::load_profile(path, mode) {
                Ok(e) => return Ok(e),
                Err(e) => errors.push(e),
            }
        }
        Err(errors.join(" / "))
    }
    #[cfg(windows)]
    unsafe fn load_profile(path: &Path, mode: u8) -> Result<Self, String> {
        let library: libloading::Library =
            libloading::os::windows::Library::load_with_flags(path, 0x100 | 0x1000)
                .map_err(|e| e.to_string())?
                .into();
        let version = *library
            .get::<unsafe extern "C" fn() -> std::ffi::c_ulong>(b"mpv_client_api_version\0")
            .map_err(|e| e.to_string())?;
        if version() >> 16 != 2 {
            return Err("libmpv API 2.x가 필요합니다.".into());
        }
        let create = *library
            .get::<unsafe extern "C" fn() -> *mut c_void>(b"mpv_create\0")
            .map_err(|e| e.to_string())?;
        let init = *library
            .get::<unsafe extern "C" fn(*mut c_void) -> c_int>(b"mpv_initialize\0")
            .map_err(|e| e.to_string())?;
        let option = *library
            .get::<unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int>(
                b"mpv_set_option_string\0",
            )
            .map_err(|e| e.to_string())?;
        let command = *library.get(b"mpv_command\0").map_err(|e| e.to_string())?;
        let get = *library
            .get(b"mpv_get_property_string\0")
            .map_err(|e| e.to_string())?;
        let free = *library.get(b"mpv_free\0").map_err(|e| e.to_string())?;
        let destroy = *library
            .get(b"mpv_terminate_destroy\0")
            .map_err(|e| e.to_string())?;
        let wait = *library
            .get(b"mpv_wait_event\0")
            .map_err(|e| e.to_string())?;
        let handle = create();
        if handle.is_null() {
            return Err("네이티브 재생 엔진 생성 실패".into());
        }
        let mut engine = Self {
            _library: library,
            handle,
            command,
            get,
            free,
            destroy,
            wait,
            closed: false,
            error: None,
            last_position: 0.,
            compatibility_output: mode > 0,
            fallback_configured: false,
            loaded: false,
            ended: false,
            handled_end: false,
            stopped: false,
            next_request: 0,
            duration: 0.,
        };
        for (k, v) in [
            ("config", "no"),
            ("load-scripts", "no"),
            ("ytdl", "no"),
            ("vo", if mode == 0 { "gpu-next" } else { "gpu" }),
            ("gpu-api", if mode == 2 { "auto" } else { "d3d11" }),
            ("gpu-context", if mode == 2 { "auto" } else { "d3d11" }),
            ("hwdec", "auto"),
            ("idle", "yes"),
            ("keep-open", "yes"),
            ("input-default-bindings", "yes"),
            ("input-vo-keyboard", "yes"),
            ("osc", "yes"),
            ("script-opts", "osc-layout=bottombar,osc-visibility=auto,osc-hidetimeout=1500,osc-fadeduration=150"),
            ("cursor-autohide", "1500"),
            ("input-cursor", "yes"),
            ("title", "아카이브 · 동영상"),
            ("access-references", "no"),
            ("demuxer-max-bytes", "134217728"),
            ("demuxer-max-back-bytes", "33554432"),
        ] {
            let k = CString::new(k).unwrap();
            let v = CString::new(v).unwrap();
            if option(handle, k.as_ptr(), v.as_ptr()) < 0 {
                return Err(format!("지원하지 않는 엔진 옵션: {}", k.to_string_lossy()));
            }
        }
        let yes = CString::new("yes").unwrap();
        for key in ["hwdec-software-fallback", "vd-lavc-software-fallback"] {
            let key = CString::new(key).unwrap();
            if option(handle, key.as_ptr(), yes.as_ptr()) >= 0 {
                engine.fallback_configured = true;
                break;
            }
        }
        if init(handle) < 0 {
            return Err("재생 엔진 초기화 실패. libmpv와 그래픽 드라이버를 확인하세요.".into());
        }
        // Public client API bindings. OSC forced mouse bindings take precedence over
        // the main input bindings when the pointer is on a controller control.
        for (key, command) in [
            ("SPACE", "cycle pause"),
            ("MBTN_LEFT", "cycle pause"),
            ("MBTN_LEFT_DBL", "cycle fullscreen"),
            ("f", "cycle fullscreen"),
            ("ESC", "set fullscreen no"),
            ("m", "cycle mute"),
            ("RIGHT", "seek 5 relative+exact"),
            ("LEFT", "seek -5 relative+exact"),
            ("Shift+RIGHT", "seek 30 relative+exact"),
            ("Shift+LEFT", "seek -30 relative+exact"),
            ("UP", "add volume 5"),
            ("DOWN", "add volume -5"),
            ("WHEEL_UP", "add volume 5"),
            ("WHEEL_DOWN", "add volume -5"),
            ("n", "script-message archive-next"),
            ("p", "script-message archive-prev"),
            ("q", "stop"),
        ] {
            engine.run(&["keybind".into(), key.into(), command.into()])?;
        }
        Ok(engine)
    }
    #[cfg(not(windows))]
    unsafe fn load(_: &Path) -> Result<Self, String> {
        Err("네이티브 재생은 Windows에서 지원합니다.".into())
    }
    fn run(&self, args: &[String]) -> Result<(), String> {
        let strings = args
            .iter()
            .map(|s| CString::new(s.as_str()).map_err(|_| "잘못된 재생 값"))
            .collect::<Result<Vec<_>, _>>()?;
        let mut pointers: Vec<_> = strings.iter().map(|s| s.as_ptr()).collect();
        pointers.push(std::ptr::null());
        let n = unsafe { (self.command)(self.handle, pointers.as_ptr()) };
        if n < 0 {
            Err(format!("재생 명령 실패 ({n})"))
        } else {
            Ok(())
        }
    }
    fn property(&self, key: &str) -> Value {
        let key = CString::new(key).unwrap();
        let p = unsafe { (self.get)(self.handle, key.as_ptr()) };
        if p.is_null() {
            return Value::Null;
        }
        let value = unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned();
        unsafe { (self.free)(p.cast()) };
        Value::String(value)
    }
    fn events(&mut self) {
        if self.loaded {
            if let Some(p) = self
                .property("time-pos")
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|n| n.is_finite() && *n >= 0.)
            {
                self.last_position = p;
            }
            if let Some(d) = self
                .property("duration")
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|n| n.is_finite() && *n >= 0.)
            {
                self.duration = d;
            }
        }
        for _ in 0..64 {
            let p = unsafe { (self.wait)(self.handle, 0.) };
            if p.is_null() {
                break;
            }
            let e = unsafe { &*p };
            if e.id == 0 {
                break;
            }
            if e.id == 1 {
                self.closed = true;
                break;
            }
            if e.id == 6 {
                self.loaded = false;
                self.stopped = false;
            }
            if e.id == 8 {
                self.loaded = true;
            }
            if e.id == 16 && !e.data.is_null() {
                #[repr(C)]
                struct Message {
                    count: c_int,
                    args: *const *const c_char,
                }
                let message = unsafe { &*e.data.cast::<Message>() };
                if message.count > 0 && message.count <= 4 && !message.args.is_null() {
                    let p = unsafe { *message.args };
                    if !p.is_null() {
                        match unsafe { CStr::from_ptr(p) }.to_bytes() {
                            b"archive-next" => self.next_request = 1,
                            b"archive-prev" => self.next_request = -1,
                            _ => {}
                        }
                    }
                }
            }
            if e.id == 7 && !e.data.is_null() {
                let f = unsafe { &*e.data.cast::<EndFile>() };
                if f.reason == 0 {
                    self.ended = true;
                }
                if f.reason == 2 {
                    self.stopped = true;
                }
                if f.reason == 4 {
                    self.error = Some(format!(
                        "미디어 재생 실패. 파일·코덱·네트워크를 확인하세요. ({})",
                        f.error
                    ));
                }
            }
        }
    }
    fn eof(&self) -> bool {
        self.loaded && (self.ended || self.property("eof-reached").as_str() == Some("yes"))
    }
    fn capabilities(&self) -> Value {
        let count = self
            .property("decoder-list/count")
            .as_str()
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0)
            .min(4096);
        let decoders:Vec<_>=(0..count).map(|i|json!({"codec":self.property(&format!("decoder-list/{i}/codec")),"decoder":self.property(&format!("decoder-list/{i}/decoder")),"description":self.property(&format!("decoder-list/{i}/description"))})).collect();
        json!({"version":self.property("mpv-version"),"ffmpeg":self.property("ffmpeg-version"),"known":decoders.iter().any(|d|d["codec"].as_str().is_some_and(|s|!s.is_empty())),"decoders":decoders,"compatibilityOutput":self.compatibility_output,"fallbackConfigured":self.fallback_configured})
    }
    fn snapshot(&self) -> Value {
        let mut out = serde_json::Map::new();
        out.insert("active".into(), Value::Bool(true));
        out.insert(
            "compatibility-output".into(),
            json!(self.compatibility_output),
        );
        for k in [
            "mpv-version",
            "media-title",
            "time-pos",
            "duration",
            "pause",
            "speed",
            "volume",
            "eof-reached",
            "video-codec",
            "audio-codec-name",
            "hwdec-current",
            "video-params/w",
            "video-params/h",
            "container-fps",
            "estimated-vf-fps",
            "frame-drop-count",
            "decoder-frame-drop-count",
            "avsync",
            "vo",
            "vid",
            "sid",
            "aid",
            "sub-delay",
            "sub-scale",
            "sub-pos",
            "sub-codepage",
            "sub-ass-override",
            "fullscreen",
            "mute",
        ] {
            out.insert(k.into(), self.property(k));
        }
        let count = self
            .property("track-list/count")
            .as_str()
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0)
            .min(128);
        let tracks: Vec<_> = (0..count)
            .map(|i| {
                let mut row = serde_json::Map::new();
                for k in [
                    "id",
                    "type",
                    "title",
                    "lang",
                    "codec",
                    "external",
                    "demux-w",
                    "demux-h",
                    "hls-bitrate",
                    "selected",
                ] {
                    row.insert(k.into(), self.property(&format!("track-list/{i}/{k}")));
                }
                Value::Object(row)
            })
            .collect();
        out.insert("tracks".into(), json!(tracks));
        Value::Object(out)
    }
}
fn directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let p = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("video");
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(p)
}
fn catalogue(app: &tauri::AppHandle, owner: &str) -> Result<PathBuf, String> {
    Ok(directory(app)?.join(format!("{:x}.json", Sha256::digest(owner.as_bytes()))))
}
fn read_items(app: &tauri::AppHandle, owner: &str) -> Result<Vec<Item>, String> {
    let p = catalogue(app, owner)?;
    if !p.exists() {
        return Ok(vec![]);
    }
    if fs::metadata(&p).map_err(|e| e.to_string())?.len() > 16 * 1024 * 1024 {
        return Err("미디어 목록 크기 초과".into());
    }
    serde_json::from_slice(&fs::read(p).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
pub(crate) fn replace(temp: &Path, dest: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Storage::FileSystem::{
            MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        };
        let a: Vec<u16> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
        let b: Vec<u16> = dest.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe {
            MoveFileExW(
                windows::core::PCWSTR(a.as_ptr()),
                windows::core::PCWSTR(b.as_ptr()),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        }
        .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        fs::rename(temp, dest).map_err(|e| e.to_string())
    }
}
fn write_json(app: &tauri::AppHandle, owner: &str, items: &[Item]) -> Result<(), String> {
    let p = catalogue(app, owner)?;
    let temp = p.with_extension("tmp");
    fs::write(&temp, serde_json::to_vec(items).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    replace(&temp, &p)
}
fn engine_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let custom = directory(app)?.join("engine.json");
    if custom.exists() {
        if let Ok(bytes) = fs::read(custom) {
            if let Ok(p) = serde_json::from_slice::<String>(&bytes) {
                let p = PathBuf::from(p);
                if p.is_absolute() && p.is_file() {
                    return p.canonicalize().map_err(|e| e.to_string());
                }
            }
        }
    }
    crate::bundled_media::file(app, "mpv/libmpv-2.dll")
}

pub fn release(app: &tauri::AppHandle) {
    if let Some(s) = app.try_state::<MediaState>() {
        if let Ok(mut s) = s.0.lock() {
            let _ = checkpoint(app, &mut s, true);
            s.playlist.clear();
            s.engine.take();
            s.owner.clear();
            s.current = None;

        }
    }
}
#[tauri::command]
pub async fn media_command(
    window: tauri::Window,
    session: String,
    action: String,
    value: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("미디어는 기본 창에서 관리하세요.".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || command(&app, &session, &action, value))
        .await
        .map_err(|e| e.to_string())?
}
include!("media_playback.rs");
include!("media_reconnect.rs");
fn command(
    app: &tauri::AppHandle,
    session: &str,
    action: &str,
    value: Option<Value>,
) -> Result<Value, String> {
    let owner = app
        .state::<crate::core::CoreState>()
        .media_owner(session)?;
    // Dialogs and downloads run before acquiring the playback lock, so status polling cannot pile up behind them.
    let mut added = vec![];
    let mut reconnect_report = None;
    let mut reconnect_changes = Vec::new();
    if ["relink-file", "relink-folder", "find-missing"].contains(&action) {
        let (changes, report) = reconnect(app, &owner, action, value.as_ref())?;
        reconnect_changes = changes;
        reconnect_report = Some(report);
    }
    if action == "add-folder" || action == "folder-queue" {
        let folder = if action == "add-folder" {
            app.dialog()
                .file()
                .blocking_pick_folder()
                .map(|f| f.into_path().map_err(|e| e.to_string()))
                .transpose()?
        } else {
            let id = value
                .as_ref()
                .and_then(Value::as_str)
                .ok_or("미디어 ID 오류")?;
            let i = read_items(app, &owner)?
                .into_iter()
                .find(|i| i.id == id && !is_remote(&i.source))
                .ok_or("로컬 영상을 선택하세요.")?;
            Path::new(&i.source).parent().map(Path::to_path_buf)
        };
        if let Some(folder) = folder {
            added = scan_folder(&folder)?;
        }
    }
    if action == "save" {
        let id = value
            .as_ref()
            .and_then(Value::as_str)
            .ok_or("미디어 ID 오류")?;
        let item = read_items(app, &owner)?
            .into_iter()
            .find(|i| i.id == id)
            .ok_or("미디어를 찾을 수 없습니다.")?;
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(&item.title)
            .blocking_save_file()
        else {
            return Ok(Value::Null);
        };
        let dest = file.into_path().map_err(|e| e.to_string())?;
        let temp = dest.with_file_name(format!(".archive-download-{}.part", uuid::Uuid::new_v4()));
        let result = (|| -> Result<(), String> {
            let mut output = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&temp)
                .map_err(|e| e.to_string())?;
            if item.source.starts_with("http://") || item.source.starts_with("https://") {
                use std::io::Read;
                let response = reqwest::blocking::Client::builder()
                    .timeout(std::time::Duration::from_secs(600))
                    .redirect(reqwest::redirect::Policy::limited(3))
                    .build()
                    .map_err(|e| e.to_string())?
                    .get(&item.source)
                    .send()
                    .map_err(|e| e.to_string())?
                    .error_for_status()
                    .map_err(|e| e.to_string())?;
                let max = 8u64 * 1024 * 1024 * 1024;
                if response.content_length().is_some_and(|n| n > max) {
                    return Err("직접 다운로드는 8GB까지 지원합니다.".into());
                }
                let bytes = std::io::copy(&mut response.take(max + 1), &mut output)
                    .map_err(|e| e.to_string())?;
                if bytes > max {
                    return Err("직접 다운로드는 8GB까지 지원합니다.".into());
                }
            } else {
                std::io::copy(
                    &mut fs::File::open(&item.source).map_err(|e| e.to_string())?,
                    &mut output,
                )
                .map_err(|e| e.to_string())?;
            }
            output.sync_all().map_err(|e| e.to_string())?;
            drop(output);
            app.state::<crate::core::CoreState>()
                .media_owner(session)?;
            replace(&temp, &dest)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result?;
        return Ok(json!(true));
    }

    if action == "codecs" {
        let test = unsafe { Engine::load(&engine_path(app)?)? };
        return Ok(test.capabilities());
    }
    if action == "bundled-engine" {
        crate::bundled_media::file(app, "mpv/libmpv-2.dll")?;
        let custom = directory(app)?.join("engine.json");
        if custom.exists() {
            fs::remove_file(custom).map_err(|e| e.to_string())?;
        }
        release(app);
        return Ok(json!(true));
    }
    if action == "engine" {
        let Some(f) = app
            .dialog()
            .file()
            .add_filter("libmpv", &["dll"])
            .blocking_pick_file()
        else {
            return Ok(Value::Null);
        };
        let p = f
            .into_path()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let test = unsafe { Engine::load(&p)? };
        drop(test);
        let dest = directory(app)?.join("engine.json");
        let temp = dest.with_extension("tmp");
        fs::write(
            &temp,
            serde_json::to_vec(&p.to_string_lossy().as_ref()).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        replace(&temp, &dest)?;
        release(app);
        return Ok(json!(true));
    }
    if action == "add-files" {
        for f in app
            .dialog()
            .file()
            .add_filter(
                "사진·동영상",
                &[
                    "mp4", "mkv", "webm", "avi", "mov", "m4v", "ts", "wmv", "m2ts", "mts", "mpg",
                    "mpeg", "vob", "flv", "f4v", "3gp", "3g2", "ogv", "mxf", "asf", "rm", "rmvb",
                    "divx", "m2v", "m2t", "ivf", "h264", "hevc", "av1", "jpg", "jpeg", "png",
                    "webp", "gif",
                ],
            )
            .add_filter("모든 파일·확장자 없이 내용으로 판별", &["*"])
            .blocking_pick_files()
            .unwrap_or_default()
        {
            let p = f
                .into_path()
                .map_err(|e| e.to_string())?
                .canonicalize()
                .map_err(|e| e.to_string())?;
            if !p.is_file() {
                continue;
            }
            let ext = p
                .extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            let photo = ["jpg", "jpeg", "png", "webp", "gif"].contains(&ext.as_str());
            added.push(Item {
                id: uuid::Uuid::new_v4().to_string(),
                title: p.file_name().unwrap_or_default().to_string_lossy().into(),
                source: p.to_string_lossy().into(),
                kind: if photo { "photo" } else { "video" }.into(),
                original_url: None,
            });
        }
    }
    if action == "add-url" {
        let text = value
            .as_ref()
            .and_then(|v| v["url"].as_str())
            .ok_or("URL 오류")?;
        let u = tauri::Url::parse(text).map_err(|e| e.to_string())?;
        if !["http", "https"].contains(&u.scheme())
            || u.host_str().is_none()
            || !u.username().is_empty()
            || u.password().is_some()
            || text.len() > 4096
        {
            return Err("HTTP·HTTPS 미디어 주소만 입력하세요.".into());
        }
        if read_items(app, &owner)?
            .iter()
            .any(|i| i.source == u.as_str() || i.original_url.as_deref() == Some(u.as_str()))
        {
            return Ok(json!(false));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let title = u
            .path_segments()
            .and_then(|mut s| s.next_back())
            .filter(|s| !s.is_empty())
            .unwrap_or(u.host_str().unwrap())
            .to_string();
        if value.as_ref().is_some_and(|v| v["kind"] == "photo") {
            use std::io::Read;
            let r = reqwest::blocking::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .redirect(reqwest::redirect::Policy::limited(3))
                .build()
                .map_err(|e| e.to_string())?
                .get(u.clone())
                .send()
                .map_err(|e| e.to_string())?
                .error_for_status()
                .map_err(|e| e.to_string())?;
            let mut bytes = vec![];
            r.take(15 * 1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            if bytes.len() > 15 * 1024 * 1024 {
                return Err("URL 사진은 15MB 이하여야 합니다.".into());
            }
            let ext = if bytes.starts_with(&[255, 216, 255]) {
                "jpg"
            } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "png"
            } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
                "webp"
            } else {
                return Err("JPEG·PNG·WebP 사진 주소가 아닙니다.".into());
            };
            let dir = directory(app)?
                .join("photos")
                .join(format!("{:x}", Sha256::digest(owner.as_bytes())));
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let p = dir.join(format!("{id}.{ext}"));
            fs::write(&p, bytes).map_err(|e| e.to_string())?;
            added.push(Item {
                id,
                title,
                source: p.to_string_lossy().into(),
                kind: "photo".into(),
                original_url: Some(u.to_string()),
            });
        } else {
            added.push(Item {
                id,
                title,
                source: u.to_string(),
                kind: "video".into(),
                original_url: None,
            });
        }
    }
    let selected = if ["subtitle-add", "screenshot"].contains(&action) {
        let file = if action == "subtitle-add" {
            app.dialog()
                .file()
                .add_filter(
                    "자막",
                    &[
                        "srt", "ass", "ssa", "vtt", "sub", "smi", "sami", "idx", "sup", "ttml",
                    ],
                )
                .blocking_pick_file()
        } else {
            app.dialog()
                .file()
                .add_filter("PNG", &["png"])
                .set_file_name("frame.png")
                .blocking_save_file()
        };
        let Some(f) = file else {
            return Ok(Value::Null);
        };
        Some(f.into_path().map_err(|e| e.to_string())?)
    } else {
        None
    };
    let state = app.state::<MediaState>();
    let mut runtime = state.0.lock().map_err(|e| e.to_string())?;
    app.state::<crate::core::CoreState>()
        .media_owner(session)?;
    if runtime.owner != owner {
        let _ = checkpoint(app, &mut runtime, true);
        runtime.engine.take();
        runtime.playlist.clear();
        runtime.availability.clear();
        runtime.fingerprint.clear();
        runtime.warning.clear();
        runtime.preferences =
            crate::media_store::preferences(&crate::media_store::open(&directory(app)?)?, &owner)?;
        runtime.owner = owner.clone();
        runtime.session = session.to_string();
        runtime.current = None;

    }
    if [
        "library",
        "add-files",
        "add-url",
        "remove",
        "add-folder",
        "folder-queue",
        "check-files",
        "relink-file",
        "relink-folder",
        "find-missing",
    ]
    .contains(&action)
    {
        if let Err(e) = pump(app, &mut runtime) {
            runtime.warning = e;
        }
        let mut items = read_items(app, &owner)?;
        for (id, source) in &reconnect_changes {
            if let Some(i) = items.iter_mut().find(|i| &i.id == id) {
                i.source = source.clone();
                runtime.availability.insert(id.clone(), true);
            }
        }
        if action == "check-files" {
            for i in &items {
                if !is_remote(&i.source) {
                    runtime
                        .availability
                        .insert(i.id.clone(), Path::new(&i.source).is_file());
                }
            }
        }

        if action == "remove" {
            let id = value
                .as_ref()
                .and_then(Value::as_str)
                .ok_or("미디어 ID 오류")?;
            items.retain(|i| i.id != id);
            if runtime.current.as_deref() == Some(id) {
                checkpoint(app, &mut runtime, true)?;
                if let Some(e) = runtime.engine.as_ref() {
                    e.run(&["stop".into()])?;
                }
                runtime.current = None;
            }
        }
        for item in added {
            if !items.iter().any(|i| {
                i.source == item.source
                    || item.original_url.is_some() && i.original_url == item.original_url
            }) {
                items.push(item);
            }
        }
        if items.len() > 10000 {
            return Err("미디어는 1만 개까지 보관합니다.".into());
        }
        if !["library", "check-files"].contains(&action) {
            write_json(app, &owner, &items)?;
        }
        for i in &items {
            if i.kind == "photo" && Path::new(&i.source).is_file() {
                let _ = app.asset_protocol_scope().allow_file(&i.source);
            }
        }
        if let Some(current) = runtime.current.clone() {
            runtime.playlist = make_queue(&items, &current, runtime.preferences.folder_queue);
        } else {
            runtime
                .playlist
                .retain(|i| items.iter().any(|v| v.id == i.id));
        }
        let rows: Vec<_> = items
            .iter()
            .map(|i| {
                let mut v = serde_json::to_value(i).unwrap();
                v["available"] = runtime
                    .availability
                    .get(&i.id)
                    .map(|v| json!(v))
                    .unwrap_or(Value::Null);
                v
            })
            .collect();
        return Ok(
            json!({"items":rows,"engineReady":engine_path(app).is_ok(),"current":runtime.current,"snapshot":runtime.snapshot(),"preferences":runtime.preferences,"report":reconnect_report}),
        );
    }
    if action == "preferences" {
        let prefs: Preferences = serde_json::from_value(value.clone().ok_or("설정 값 오류")?)
            .map_err(|e| e.to_string())?;
        prefs.validate()?;
        if let Some(e) = runtime.engine.as_ref() {
            if let Err(error) = apply_subtitles(e, &prefs) {
                let _ = apply_subtitles(e, &runtime.preferences);
                return Err(error);
            }
        }
        if let Err(error) = crate::media_store::put_preferences(
            &crate::media_store::open(&directory(app)?)?,
            &owner,
            &prefs,
        ) {
            if let Some(e) = runtime.engine.as_ref() {
                let _ = apply_subtitles(e, &runtime.preferences);
            }
            return Err(error);
        }
        runtime.preferences = prefs;
        if let Some(current) = runtime.current.clone() {
            runtime.playlist = make_queue(
                &read_items(app, &owner)?,
                &current,
                runtime.preferences.folder_queue,
            );
        }
    } else if action == "release" {
        checkpoint(app, &mut runtime, true)?;
        runtime.current = None;
        runtime.playlist.clear();
        runtime.engine.take();

        return Ok(json!({"active":false}));
    } else if [
        "open",
        "restart",
        "retry-software",
        "next",
        "previous",
        "queue-open",
    ]
    .contains(&action)
    {
        if action == "next" || action == "previous" {
            advance(app, &mut runtime, if action == "next" { 1 } else { -1 })?;
        } else {
            let id = if action == "restart" || action == "retry-software" {
                runtime.current.clone().ok_or("영상을 먼저 여세요.")?
            } else {
                value
                    .as_ref()
                    .and_then(Value::as_str)
                    .ok_or("미디어 ID 오류")?
                    .to_string()
            };
            let items = read_items(app, &owner)?;
            let item = items
                .iter()
                .find(|i| i.id == id && i.kind == "video")
                .ok_or("동영상을 찾을 수 없습니다.")?
                .clone();
            if action != "queue-open" {
                runtime.playlist = make_queue(&items, &id, runtime.preferences.folder_queue);
            }
            let keep = if action == "retry-software" {
                runtime.engine.as_ref().map(|e| e.last_position)
            } else {
                None
            };
            checkpoint(app, &mut runtime, true)?;
            open_item(
                app,
                &mut runtime,
                &item,
                action == "restart",
                keep,
                action == "retry-software",
            )?;
        }
    } else if action != "snapshot" {
        let e = runtime.engine.as_ref().ok_or("동영상을 먼저 여세요.")?;
        let number = || {
            value
                .as_ref()
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite())
                .ok_or("재생 값 오류")
        };
        let args = match action {
            "pause" => vec!["cycle".into(), "pause".into()],
            "fullscreen" => vec!["cycle".into(), "fullscreen".into()],
            "mute" => vec!["cycle".into(), "mute".into()],
            "seek-relative" => vec![
                "seek".into(),
                number()?.clamp(-600., 600.).to_string(),
                "relative+exact".into(),
            ],
            "stop" => vec!["stop".into()],
            "seek" => vec![
                "seek".into(),
                number()?.clamp(0., 31536000.).to_string(),
                "absolute+exact".into(),
            ],
            "speed" | "volume" | "sub-delay" => vec![
                "set".into(),
                action.into(),
                match action {
                    "speed" => number()?.clamp(0.25, 4.),
                    "volume" => number()?.clamp(0., 100.),
                    _ => number()?.clamp(-600., 600.),
                }
                .to_string(),
            ],
            "aid" | "sid" => {
                let n = number()?;
                if n.fract() != 0. || !(-1. ..=10000.).contains(&n) {
                    return Err("트랙 ID 오류".into());
                }
                vec![
                    "set".into(),
                    action.into(),
                    if n < 0. { "no".into() } else { n.to_string() },
                ]
            }
            "hwdec" => {
                let mode = value
                    .as_ref()
                    .and_then(Value::as_str)
                    .ok_or("디코더 설정 오류")?;
                if !["auto", "no", "d3d11va", "d3d11va-copy"].contains(&mode) {
                    return Err("디코더 설정 오류".into());
                }
                vec!["set".into(), "hwdec".into(), mode.into()]
            }
            "subtitle-reload" => {
                if e.property("current-tracks/sub/external").as_str() != Some("yes") {
                    return Err("선택된 외부 텍스트 자막이 없습니다.".into());
                }
                vec!["sub-reload".into()]
            }
            "subtitle-add" => vec![
                "sub-add".into(),
                selected.unwrap().to_string_lossy().into(),
                "select".into(),
            ],
            "screenshot" => {
                let p = selected.unwrap();
                if !p.extension().is_some_and(|s| s.eq_ignore_ascii_case("png")) {
                    return Err("PNG 파일로 저장하세요.".into());
                }
                vec![
                    "screenshot-to-file".into(),
                    p.to_string_lossy().into(),
                    "video".into(),
                ]
            }
            _ => return Err("지원하지 않는 미디어 동작".into()),
        };
        if action == "stop" {
            checkpoint(app, &mut runtime, true)?;
        }
        runtime
            .engine
            .as_ref()
            .ok_or("영상을 먼저 여세요.")?
            .run(&args)?;
        if action == "stop" {
            if let Some(e) = runtime.engine.as_ref() {
                e.run(&["set".into(), "force-window".into(), "no".into()])?;
            }
            runtime.current = None;
        }
    }
    app.state::<crate::core::CoreState>()
        .media_owner(session)?;
    Ok(runtime.snapshot())
}

