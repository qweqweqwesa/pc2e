use serde::{Deserialize, Serialize};
use std::{fs, io, path::PathBuf};
use tempfile::NamedTempFile;
use uuid::Uuid;
type Result<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Root {
    pub id: String,
    pub path: PathBuf,
    #[serde(default)]
    pub stable_path: Option<PathBuf>,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub version: u8,
    pub active_root_id: String,
    pub roots: Vec<Root>,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    pub root_id: String,
    pub relative_path: String,
}
pub struct Library {
    config: PathBuf,
    default: PathBuf,
    settings: Settings,
}
pub struct Import {
    pub temp: NamedTempFile,
    root: Root,
    directory: PathBuf,
    stem: String,
    extension: String,
    size: u64,
}
impl Library {
    pub fn open(config: PathBuf, default: PathBuf) -> Result<Self> {
        let settings = match fs::read(&config) {
            Ok(bytes) => {
                if bytes.len() > 1024 * 1024 {
                    return Err("음악 위치 설정 파일이 너무 큽니다.".into());
                }
                let s: Settings = serde_json::from_slice(&bytes).map_err(err)?;
                if s.version != 1
                    || s.roots.len() > 256
                    || !s.roots.iter().any(|r| r.id == s.active_root_id)
                    || s.roots.iter().any(|r| !r.path.is_absolute())
                {
                    return Err("음악 위치 설정이 올바르지 않습니다.".into());
                }
                s
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let root = Root {
                    id: Uuid::new_v4().to_string(),
                    stable_path: catalog::stable(&default),
                    path: default.clone(),
                };
                Settings {
                    version: 1,
                    active_root_id: root.id.clone(),
                    roots: vec![root],
                }
            }
            Err(e) => return Err(err(e)),
        };
        Ok(Self {
            config,
            default,
            settings,
        })
    }
    pub fn settings(&self) -> Settings {
        self.settings.clone()
    }
    pub fn active(&self) -> Result<Root> {
        self.settings
            .roots
            .iter()
            .find(|r| r.id == self.settings.active_root_id)
            .cloned()
            .ok_or_else(|| "음악 폴더를 선택하세요.".into())
    }
    fn save_settings(&self, settings: &Settings) -> Result<()> {
        let parent = self.config.parent().ok_or("설정 경로 오류")?;
        fs::create_dir_all(parent).map_err(err)?;
        let mut file = NamedTempFile::new_in(parent).map_err(err)?;
        serde_json::to_writer(file.as_file_mut(), settings).map_err(err)?;
        file.as_file().sync_all().map_err(err)?;
        file.persist(&self.config).map_err(err)?;
        Ok(())
    }
    pub fn choose(&mut self, path: PathBuf) -> Result<Settings> {
        if !path.is_dir() {
            return Err("사용할 수 있는 음악 폴더를 선택하세요.".into());
        }
        let path = fs::canonicalize(path).map_err(err)?;
        self.select(path)
    }
    fn select(&mut self, path: PathBuf) -> Result<Settings> {
        let mut next = self.settings.clone();
        let id = if let Some(root) = next.roots.iter().find(|r| r.path == path) {
            root.id.clone()
        } else {
            if next.roots.len() >= 256 {
                return Err("등록된 음악 위치가 너무 많습니다.".into());
            }
            let id = Uuid::new_v4().to_string();
            next.roots.push(Root {
                id: id.clone(),
                stable_path: catalog::stable(&path),
                path,
            });
            id
        };
        next.active_root_id = id;
        self.save_settings(&next)?;
        self.settings = next;
        Ok(self.settings())
    }
    pub fn reset(&mut self) -> Result<Settings> {
        self.select(self.default.clone())
    }
    pub fn begin(
        &self,
        artist: &str,
        album: &str,
        name: &str,
        disc: Option<u32>,
        number: Option<u32>,
        extension: &str,
        size: u64,
    ) -> Result<Import> {
        let extension = extension.to_ascii_lowercase();
        if !["mp3", "m4a", "wav", "ogg", "flac", "aac"].contains(&extension.as_str()) || size == 0 {
            return Err("지원하는 음악 파일을 선택하세요.".into());
        }
        let mut root = self.active()?;
        if let Some(stable) = &root.stable_path {
            // Windows can resolve a volume GUID even before the default Media
            // directory exists. Create that directory through its recorded volume,
            // never through a drive letter that may now belong to another disk.
            // User-selected missing roots still require an explicit reconnection.
            if !stable.is_dir() && root.path != self.default {
                return Err("저장 장치 연결 필요".into());
            }
            root.path = stable.clone();
        }
        fs::create_dir_all(&root.path).map_err(err)?;
        let canonical = fs::canonicalize(&root.path).map_err(err)?;
        root.path = canonical.clone();
        // Persist root identity before bytes/metadata can reference it, including the first default import.
        self.save_settings(&self.settings)?;
        let mut directory = canonical.clone();
        for component in [
            safe_component(artist, "알 수 없는 아티스트"),
            safe_component(album, "알 수 없는 앨범"),
        ] {
            directory.push(component);
            match fs::create_dir(&directory) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(err(e)),
            }
            let actual = fs::canonicalize(&directory).map_err(err)?;
            if !actual.starts_with(&canonical) || !actual.is_dir() {
                return Err("음악 폴더 밖으로 연결된 경로는 사용할 수 없습니다.".into());
            }
            directory = actual;
        }
        let prefix = match (disc.filter(|n| *n > 1), number.filter(|n| *n > 0)) {
            (Some(d), Some(n)) => format!("{d}-{n:02} "),
            (_, Some(n)) => format!("{n:02} "),
            _ => String::new(),
        };
        let stem = format!("{prefix}{}", safe_component(name, "제목 없음"));
        let temp = tempfile::Builder::new()
            .prefix(".archive-import-")
            .suffix(".part")
            .tempfile_in(&directory)
            .map_err(err)?;
        Ok(Import {
            temp,
            root,
            directory,
            stem,
            extension,
            size,
        })
    }
    pub fn resolve(&self, media: &MediaFile) -> Result<PathBuf> {
        let root = self
            .settings
            .roots
            .iter()
            .find(|r| r.id == media.root_id)
            .ok_or("등록되지 않은 음악 위치입니다.")?;
        let components: Vec<_> = media.relative_path.split('/').collect();
        if components.len() != 3
            || components.iter().any(|c| {
                c.is_empty()
                    || *c == "."
                    || *c == ".."
                    || c.contains(['\\', ':'])
                    || c.chars().any(|ch| ch.is_control())
            })
        {
            return Err("음악 파일 경로가 올바르지 않습니다.".into());
        }
        let root = fs::canonicalize(root.stable_path.as_ref().unwrap_or(&root.path))
            .map_err(|_| "음악 보관 폴더가 연결되어 있는지 확인하세요.".to_string())?;
        let file = fs::canonicalize(root.join(&media.relative_path))
            .map_err(|_| "음악 파일을 찾을 수 없습니다. 보관 폴더를 확인하세요.".to_string())?;
        if !file.starts_with(&root) || !file.is_file() {
            return Err("음악 폴더 밖의 경로는 재생할 수 없습니다.".into());
        }
        Ok(file)
    }
}
impl Import {
    pub fn publish(self) -> Result<(MediaFile, PathBuf)> {
        if self.temp.as_file().metadata().map_err(err)?.len() != self.size {
            return Err("음악 파일 복사가 끝나지 않았습니다.".into());
        }
        self.temp.as_file().sync_all().map_err(err)?;
        if fs::canonicalize(&self.directory).map_err(err)? != self.directory {
            return Err("가져오는 동안 음악 폴더가 변경되었습니다.".into());
        }
        let mut temp = self.temp;
        for suffix in 0..10000 {
            let name = if suffix == 0 {
                format!("{}.{}", self.stem, self.extension)
            } else {
                format!("{} ({}).{}", self.stem, suffix + 1, self.extension)
            };
            let target = self.directory.join(name);
            match temp.persist_noclobber(&target) {
                Ok(file) => {
                    drop(file);
                    let relative = target
                        .strip_prefix(&self.root.path)
                        .map_err(err)?
                        .components()
                        .map(|c| c.as_os_str().to_string_lossy().to_string())
                        .collect::<Vec<_>>()
                        .join("/");
                    return Ok((
                        MediaFile {
                            root_id: self.root.id,
                            relative_path: relative,
                        },
                        target,
                    ));
                }
                Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => temp = e.file,
                Err(e) => return Err(err(e)),
            }
        }
        Err("같은 이름의 파일이 너무 많습니다.".into())
    }
}
pub fn safe_component(value: &str, fallback: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|ch| {
            if ch.is_control() || "<>:\"/\\|?*".contains(ch) {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim();
    let mut name = if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned
            .chars()
            .take(60)
            .collect::<String>()
            .trim_end_matches(['.', ' '])
            .to_string()
    };
    let base = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if ["CON", "PRN", "AUX", "NUL", "CLOCK$"].contains(&base.as_str())
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && base.as_bytes()[3].is_ascii_digit())
    {
        name.insert(0, '_');
    }
    name
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::Path;
    fn library(dir: &Path) -> Library {
        Library::open(
            dir.join("app/settings.json"),
            dir.join("Music/아카이브/Media"),
        )
        .unwrap()
    }
    #[test]
    fn filenames_and_reserved_names() {
        assert_eq!(safe_component(" A/B:C? ", "x"), "A_B_C_");
        assert_eq!(safe_component("CON.txt", "x"), "_CON.txt");
        assert_eq!(safe_component("..", "x"), "x");
        assert!(safe_component(&"한".repeat(90), "x").chars().count() <= 60);
    }
    #[test]
    fn copy_layout_collision_and_restart() {
        let dir = tempfile::tempdir().unwrap();
        let l = library(dir.path());
        let mut first = l
            .begin("가수", "앨범", "노래", Some(2), Some(3), "MP3", 3)
            .unwrap();
        first.temp.write_all(b"one").unwrap();
        let (media, file) = first.publish().unwrap();
        assert!(media.relative_path.ends_with("가수/앨범/2-03 노래.mp3"));
        let mut second = l
            .begin("가수", "앨범", "노래", Some(2), Some(3), "mp3", 3)
            .unwrap();
        second.temp.write_all(b"two").unwrap();
        let (_, other) = second.publish().unwrap();
        assert_ne!(file, other);
        assert_eq!(fs::read(&file).unwrap(), b"one");
        let restored = library(dir.path());
        assert_eq!(restored.resolve(&media).unwrap(), file);
    }
    #[test]
    fn first_default_import_creates_missing_volume_directory_and_reopens() {
        let dir = tempfile::tempdir().unwrap();
        let mut l = library(dir.path());
        let stable = dir.path().join("mounted-volume/Music/아카이브/Media");
        l.settings.roots[0].stable_path = Some(stable.clone());
        // Also covers selecting "default location" before the first import.
        l.save_settings(&l.settings).unwrap();
        assert!(!stable.exists());
        let mut pending = l.begin("가수", "앨범", "첫 곡", None, None, "wav", 3).unwrap();
        pending.temp.write_all(b"wav").unwrap();
        let (media, path) = pending.publish().unwrap();
        assert!(path.starts_with(fs::canonicalize(&stable).unwrap()));
        assert!(!l.default.exists(), "must use recorded stable volume, not drive-letter alias");
        let reopened = library(dir.path());
        assert_eq!(fs::read(reopened.resolve(&media).unwrap()).unwrap(), b"wav");
    }
    #[test]
    fn missing_selected_volume_is_not_recreated_or_redirected() {
        let dir = tempfile::tempdir().unwrap();
        let mut l = library(dir.path());
        let custom = dir.path().join("selected-folder");
        fs::create_dir(&custom).unwrap();
        l.choose(custom.clone()).unwrap();
        let missing = dir.path().join("missing-volume/library");
        let active = l.settings.active_root_id.clone();
        l.settings.roots.iter_mut().find(|r| r.id == active).unwrap().stable_path = Some(missing.clone());
        assert!(l.begin("a", "b", "c", None, None, "wav", 3).is_err());
        assert!(!missing.exists());
        assert_eq!(fs::read_dir(&custom).unwrap().count(), 0);
    }
    #[test]
    fn custom_roots_and_future_imports_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut l = library(dir.path());
        let mut first = l.begin("a", "b", "old", None, None, "wav", 1).unwrap();
        first.temp.write_all(b"1").unwrap();
        let (media, path) = first.publish().unwrap();
        let custom = dir.path().join("external");
        fs::create_dir(&custom).unwrap();
        l.choose(custom.clone()).unwrap();
        let mut next = l.begin("a", "b", "new", None, None, "wav", 1).unwrap();
        next.temp.write_all(b"2").unwrap();
        let (_, new) = next.publish().unwrap();
        assert!(new.starts_with(custom));
        assert_eq!(l.resolve(&media).unwrap(), path);
        l.reset().unwrap();
        assert_eq!(l.resolve(&media).unwrap(), path);
    }
    #[test]
    fn partial_import_and_traversal_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let l = library(dir.path());
        let pending = l.begin("a", "b", "partial", None, None, "wav", 4).unwrap();
        let temp = pending.temp.path().to_path_buf();
        assert!(pending.publish().is_err());
        assert!(!temp.exists());
        assert!(l
            .resolve(&MediaFile {
                root_id: l.active().unwrap().id,
                relative_path: "../secret/x".into()
            })
            .is_err());
        assert!(l.begin("a", "b", "x", None, None, "exe", 1).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn symlink_escape_rejected() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let l = library(dir.path());
        let root = l.active().unwrap().path;
        fs::create_dir_all(&root).unwrap();
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        symlink(&outside, root.join("artist")).unwrap();
        assert!(l
            .begin("artist", "album", "song", None, None, "wav", 1)
            .is_err());
    }
}

pub mod catalog;

pub mod player;

pub mod playback_store;


