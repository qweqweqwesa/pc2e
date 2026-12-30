//! Optional engines installed through settings; no PATH lookup.
use std::path::PathBuf;
pub fn file(app: &tauri::AppHandle, relative: &str) -> Result<PathBuf, String> {
    let id = if relative.starts_with("mpv/") { "video" } else if relative.starts_with("ffmpeg/") { "audio" } else { return Err("승인되지 않은 엔진 파일입니다.".into()); };
    crate::optional_engines::file(app, id, relative)
}
