//! Independent music collections and removable folder identities. No server imports.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Component, Path, PathBuf},
};
use uuid::Uuid;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Collection {
    pub id: String,
    pub name: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub library_id: String,
    pub path: PathBuf,
    pub stable_path: Option<PathBuf>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub collections: Vec<Collection>,
    pub folders: Vec<Folder>,
    pub import_library_id: String,
}
impl Default for Catalog {
    fn default() -> Self {
        Self {
            collections: vec![Collection {
                id: "main".into(),
                name: "기본 보관함".into(),
            }],
            folders: vec![],
            import_library_id: "main".into(),
        }
    }
}
pub fn relative(value: &str) -> Result<PathBuf, String> {
    if value.is_empty() || value.contains(['\\', ':']) || value.chars().any(char::is_control) {
        return Err("음악 상대 경로 오류".into());
    }
    let p = PathBuf::from(value);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("음악 폴더 밖 경로는 허용하지 않습니다.".into());
    }
    Ok(p)
}
impl Folder {
    pub fn root(&self) -> Result<PathBuf, String> {
        let p = self.stable_path.as_ref().unwrap_or(&self.path);
        fs::canonicalize(p).map_err(|_| "음악 폴더 연결 필요".into())
    }
    pub fn resolve(&self, value: &str) -> Result<PathBuf, String> {
        let rel = relative(value)?;
        let root = self.root()?;
        let file = fs::canonicalize(root.join(rel))
            .map_err(|_| "음악 파일을 찾을 수 없습니다.".to_string())?;
        if !file.starts_with(root) || !file.is_file() {
            return Err("음악 폴더 밖 파일은 사용할 수 없습니다.".into());
        }
        Ok(file)
    }
}
impl Catalog {
    pub fn read(path: &Path) -> Result<Self, String> {
        if !path.exists() {
            return Ok(Self::default());
        }
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("보관함 설정 크기 초과".into());
        }
        let s: Self = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        if s.collections.is_empty()
            || s.collections.len() > 256
            || s.folders.len() > 1024
            || !s.collections.iter().any(|c| c.id == s.import_library_id)
            || s.folders
                .iter()
                .any(|f| !s.collections.iter().any(|c| c.id == f.library_id))
        {
            return Err("보관함 설정 오류".into());
        }
        Ok(s)
    }
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let parent = path.parent().ok_or("설정 경로 오류")?;
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
        serde_json::to_writer(temp.as_file_mut(), self).map_err(|e| e.to_string())?;
        temp.as_file().sync_all().map_err(|e| e.to_string())?;
        temp.persist(path).map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn create(&mut self, name: &str) -> Result<String, String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 120 || self.collections.len() >= 256 {
            return Err("보관함 이름/개수 오류".into());
        }
        let id = Uuid::new_v4().to_string();
        self.collections.push(Collection {
            id: id.clone(),
            name: name.into(),
        });
        Ok(id)
    }
    pub fn attach(&mut self, library_id: &str, path: PathBuf) -> Result<String, String> {
        if !self.collections.iter().any(|c| c.id == library_id) || self.folders.len() >= 1024 {
            return Err("보관함 선택/폴더 개수 오류".into());
        }
        let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
        if !path.is_dir() {
            return Err("음악 폴더를 선택하세요.".into());
        }
        let stable_path = stable(&path);
        if let Some(f) = self.folders.iter().find(|f| {
            f.library_id == library_id
                && (f.path == path || stable_path.is_some() && f.stable_path == stable_path)
        }) {
            return Ok(f.id.clone());
        }
        let id = Uuid::new_v4().to_string();
        self.folders.push(Folder {
            id: id.clone(),
            library_id: library_id.into(),
            path,
            stable_path,
        });
        Ok(id)
    }
    pub fn reconnect(&mut self, id: &str, path: PathBuf) -> Result<(), String> {
        let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
        if !path.is_dir() {
            return Err("음악 폴더를 선택하세요.".into());
        }
        let f = self
            .folders
            .iter_mut()
            .find(|f| f.id == id)
            .ok_or("등록 폴더 없음")?;
        f.stable_path = stable(&path);
        f.path = path;
        Ok(())
    }
}
#[cfg(not(windows))]
pub fn stable(_: &Path) -> Option<PathBuf> {
    None
}
#[cfg(windows)]
pub fn stable(path: &Path) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    #[link(name = "kernel32")]
    extern "system" {
        fn GetVolumePathNameW(path: *const u16, out: *mut u16, size: u32) -> i32;
        fn GetVolumeNameForVolumeMountPointW(path: *const u16, out: *mut u16, size: u32) -> i32;
    }
    let input: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut mount = vec![0u16; 32768];
    let mut name = vec![0u16; 128];
    unsafe {
        if GetVolumePathNameW(input.as_ptr(), mount.as_mut_ptr(), mount.len() as u32) == 0
            || GetVolumeNameForVolumeMountPointW(
                mount.as_ptr(),
                name.as_mut_ptr(),
                name.len() as u32,
            ) == 0
        {
            return None;
        }
    }
    let mount = PathBuf::from(OsString::from_wide(
        &mount[..mount.iter().position(|n| *n == 0)?],
    ));
    let name = PathBuf::from(OsString::from_wide(
        &name[..name.iter().position(|n| *n == 0)?],
    ));
    let suffix = path.strip_prefix(mount).ok()?;
    Some(name.join(suffix))
}
