//! Only the main webview may start the installed maintenance process.
//! No executable name, local path or shell expression comes from the browser.
#[tauri::command]
pub fn manage_installation(window: tauri::WebviewWindow, restore: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("홈 화면에서만 사용할 수 있습니다.".into());
    }
    #[cfg(windows)]
    {
        let root = std::path::PathBuf::from(
            std::env::var_os("LOCALAPPDATA").ok_or("Windows 설치 경로를 확인할 수 없습니다.")?
        ).join("Archive");
        let backup = root.join("backup");
        let manager = backup.join("ArchiveManager.exe");
        if !manager.is_file() {
            return Err("설치 관리자가 없습니다. GitHub에서 받은 ArchiveSetup.exe를 다시 실행하세요.".into());
        }
        if restore && (!backup.join("previous.exe").is_file() ||
                       !backup.join("previous.exe.sha256").is_file()) {
            return Err("아직 복구할 이전 버전이 없습니다.".into());
        }
        std::process::Command::new(manager)
            .current_dir(root)
            .arg(if restore { "restore" } else { "update" })
            .spawn()
            .map_err(|e| format!("설치 관리자를 열지 못했습니다. {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = restore;
        Err("Windows 전용 기능입니다.".into())
    }
}
