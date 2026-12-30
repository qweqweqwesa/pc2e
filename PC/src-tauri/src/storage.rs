//! Fixed application-owned storage. Never search, import or relocate earlier data.
use std::{fs, path::PathBuf};
use tauri::Manager;
pub fn root(app: &tauri::AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    Ok(app.path().local_data_dir()?.join("Archive"))
}
pub fn prepare_environment() -> Result<(), Box<dyn std::error::Error>> {
    let base = std::env::var_os("LOCALAPPDATA").ok_or_else(|| std::io::Error::other("LOCALAPPDATA를 확인할 수 없습니다."))?;
    let temp = PathBuf::from(base).join("Archive/cache/app/temp");
    fs::create_dir_all(&temp)?;
    std::env::set_var("TEMP", &temp); std::env::set_var("TMP", &temp);
    Ok(())
}
