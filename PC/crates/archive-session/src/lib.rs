use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;
const MAX: usize = 128 * 1024;
#[cfg(windows)]
const ENTROPY: &[u8] = b"com.archive.desktop.v2/firebase-session/v1";

pub trait Protector {
    fn protect(&self, bytes: &[u8]) -> Result<Vec<u8>, String>;
    fn unprotect(&self, bytes: &[u8]) -> Result<Vec<u8>, String>;
}
pub struct WindowsProtection;
impl Protector for WindowsProtection {
    fn protect(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
        crypt(bytes, true)
    }
    fn unprotect(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
        crypt(bytes, false)
    }
}
#[cfg(not(windows))]
fn crypt(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("로그인 보관은 Windows 보안 저장소에서만 지원합니다.".into())
}
#[cfg(windows)]
fn crypt(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    if bytes.len() > 16 * 1024 * 1024 + 16384 {
        return Err("로그인 정보 크기 오류".into());
    }
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: ENTROPY.len() as u32,
        pbData: ENTROPY.as_ptr() as *mut u8,
    };
    let mut output: CRYPT_INTEGER_BLOB = unsafe { std::mem::zeroed() };
    // Current Windows user scope: deliberately do not use CRYPTPROTECT_LOCAL_MACHINE.
    let ok = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                std::ptr::null(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if ok == 0 {
        return Err(
            "Windows 보안 저장소 처리 실패. 같은 Windows 계정에서 다시 로그인하세요.".into(),
        );
    }
    let result =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    if !encrypt {
        for i in 0..output.cbData as usize {
            unsafe {
                std::ptr::write_volatile(output.pbData.add(i), 0);
            }
        }
    }
    unsafe {
        LocalFree(output.pbData.cast());
    }
    Ok(result)
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Saved {
    version: u32,
    project: String,
    auth: String,
    sync_uid: Option<String>,
}
pub struct Vault<P: Protector> {
    directory: PathBuf,
    project: String,
    api_key: String,
    protector: P,
}
impl<P: Protector> Vault<P> {
    pub fn new(directory: PathBuf, project: String, api_key: String, protector: P) -> Self {
        Self {
            directory,
            project,
            api_key,
            protector,
        }
    }
    fn path(&self) -> PathBuf {
        self.directory.join("firebase-session.dpapi")
    }
    fn validate(&self, text: &str) -> Result<String, String> {
        if text.len() > MAX {
            return Err("로그인 정보 크기 오류".into());
        }
        let v: Value = serde_json::from_str(text).map_err(|_| "로그인 정보 형식 오류")?;
        let uid = v["uid"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128 && !s.contains(['/', '.', '\0']))
            .ok_or("로그인 계정 오류")?;
        if v["apiKey"].as_str() != Some(self.api_key.as_str())
            || v["appName"].as_str() != Some("archive-core")
        {
            return Err("로그인 프로젝트가 일치하지 않습니다.".into());
        }
        if v["stsTokenManager"]["refreshToken"]
            .as_str()
            .is_none_or(|s| s.is_empty() || s.len() > 16384)
        {
            return Err("로그인 갱신 정보 오류".into());
        }
        if !v["emailVerified"].is_boolean()
            || !v["isAnonymous"].is_boolean()
            || !v["stsTokenManager"]["accessToken"].is_string()
            || !v["stsTokenManager"]["expirationTime"].is_number()
        {
            return Err("로그인 사용자 정보 형식 오류".into());
        }
        for field in [
            "displayName",
            "email",
            "phoneNumber",
            "photoURL",
            "tenantId",
            "_redirectEventId",
            "createdAt",
            "lastLoginAt",
        ] {
            if !v[field].is_null() && !v[field].is_string() {
                return Err("로그인 사용자 정보 형식 오류".into());
            }
        }
        Ok(uid.to_owned())
    }
    fn load(&self) -> Result<Option<Saved>, String> {
        let file = match fs::File::open(self.path()) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("저장된 로그인을 읽지 못했습니다.".into()),
        };
        let mut bytes = Vec::new();
        file.take((MAX + 16385) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| "저장된 로그인 읽기 실패")?;
        if bytes.len() > MAX + 16384 {
            return Err("저장된 로그인 크기 오류".into());
        }
        let plain = Zeroizing::new(self.protector.unprotect(&bytes)?);
        let saved: Saved = serde_json::from_slice(&plain).map_err(|_| "저장된 로그인 형식 오류")?;
        if saved.version != 1 || saved.project != self.project {
            return Err("저장된 로그인 버전·프로젝트 오류".into());
        }
        self.validate(&saved.auth)?;
        Ok(Some(saved))
    }
    fn save(&self, saved: &Saved) -> Result<(), String> {
        let plain = Zeroizing::new(serde_json::to_vec(saved).map_err(|_| "로그인 보관 형식 오류")?);
        if plain.len() > MAX {
            return Err("로그인 정보 크기 오류".into());
        }
        let encrypted = self.protector.protect(&plain)?;
        fs::create_dir_all(&self.directory).map_err(|_| "로그인 보관 폴더 생성 실패")?;
        let temp = self.directory.join("firebase-session.next");
        // This path contains ciphertext only, including on interrupted writes.
        let result = (|| {
            let mut f = fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .open(&temp)
                .map_err(|_| "로그인 임시 저장 실패")?;
            f.write_all(&encrypted).map_err(|_| "로그인 보관 실패")?;
            f.sync_all().map_err(|_| "로그인 보관 실패")?;
            drop(f);
            replace(&temp, &self.path())
        })();
        if result.is_err() {
            let _ = fs::remove_file(temp);
        }
        result
    }
    pub fn read_auth(&self) -> Result<Option<String>, String> {
        Ok(self.load()?.map(|s| s.auth))
    }
    pub fn write_auth(&self, auth: String) -> Result<(), String> {
        let uid = self.validate(&auth)?;
        let previous = self.load()?;
        let sync_uid = previous.and_then(|s| {
            if self.validate(&s.auth).ok().as_deref() == Some(&uid) {
                s.sync_uid
            } else {
                None
            }
        });
        self.save(&Saved {
            version: 1,
            project: self.project.clone(),
            auth,
            sync_uid,
        })
    }
    pub fn sync_enabled(&self, uid: &str) -> Result<bool, String> {
        Ok(self.load()?.is_some_and(|s| {
            s.sync_uid.as_deref() == Some(uid)
                && self.validate(&s.auth).ok().as_deref() == Some(uid)
        }))
    }
    pub fn set_sync(&self, uid: &str, enabled: bool) -> Result<(), String> {
        let mut saved = self.load()?.ok_or("저장된 로그인이 없습니다.")?;
        if self.validate(&saved.auth)? != uid {
            return Err("로그인 계정이 변경되었습니다.".into());
        }
        saved.sync_uid = enabled.then(|| uid.to_owned());
        self.save(&saved)
    }
    pub fn clear(&self) -> Result<(), String> {
        // Remove interrupted ciphertext first. Never remove personal records or music.
        for p in [self.directory.join("firebase-session.next"), self.path()] {
            match fs::remove_file(p) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err("저장된 로그인 삭제 실패".into()),
            }
        }
        Ok(())
    }
}
#[cfg(not(windows))]
fn replace(from: &Path, to: &Path) -> Result<(), String> {
    fs::rename(from, to).map_err(|_| "로그인 파일 교체 실패".into())
}
#[cfg(windows)]
fn replace(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let from: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe {
        MoveFileExW(
            from.as_ptr(),
            to.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        return Err("로그인 파일 교체 실패".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    static SERIAL: AtomicUsize = AtomicUsize::new(0);
    struct TestProtector {
        fail: AtomicBool,
    }
    // Deliberately a fake, used only to test file lifecycle. Not cryptography.
    impl Protector for TestProtector {
        fn protect(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
            if self.fail.load(Ordering::SeqCst) {
                return Err("injected encryption failure".into());
            }
            let mut out = b"TEST".to_vec();
            out.extend(bytes.iter().map(|x| x ^ 0xaa));
            Ok(out)
        }
        fn unprotect(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
            if !bytes.starts_with(b"TEST") {
                return Err("invalid ciphertext".into());
            }
            Ok(bytes[4..].iter().map(|x| x ^ 0xaa).collect())
        }
    }
    fn fixture() -> Vault<TestProtector> {
        let dir = std::env::temp_dir().join(format!(
            "archive-session-test-{}-{}",
            std::process::id(),
            SERIAL.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        Vault::new(
            dir,
            "project".into(),
            "key".into(),
            TestProtector {
                fail: AtomicBool::new(false),
            },
        )
    }
    fn auth(uid: &str, token: &str) -> String {
        serde_json::json!({"uid":uid,"appName":"archive-core","apiKey":"key","emailVerified":true,"isAnonymous":false,"stsTokenManager":{"refreshToken":token,"accessToken":"test-token","expirationTime":1234567890}}).to_string()
    }
    #[test]
    fn restart_refresh_and_account_scoped_preference() {
        let v = fixture();
        assert_eq!(v.read_auth().unwrap(), None);
        v.write_auth(auth("user", "refresh-secret")).unwrap();
        v.set_sync("user", true).unwrap();
        v.write_auth(auth("user", "rotated-secret")).unwrap();
        assert!(v.sync_enabled("user").unwrap());
        assert!(!v.sync_enabled("other").unwrap());
        assert!(v.set_sync("other", true).is_err());
        let reopened = Vault::new(
            v.directory.clone(),
            "project".into(),
            "key".into(),
            TestProtector {
                fail: AtomicBool::new(false),
            },
        );
        assert_eq!(
            reopened.read_auth().unwrap(),
            Some(auth("user", "rotated-secret"))
        );
        reopened
            .write_auth(auth("other", "new-account-token"))
            .unwrap();
        assert!(!reopened.sync_enabled("other").unwrap());
        v.clear().unwrap();
        let _ = fs::remove_dir_all(&v.directory);
    }
    #[test]
    fn plaintext_is_never_written_and_encryption_failure_preserves_previous_session() {
        let v = fixture();
        v.write_auth(auth("user", "private-refresh-secret"))
            .unwrap();
        let old = fs::read(v.path()).unwrap();
        assert!(!String::from_utf8_lossy(&old).contains("private-refresh-secret"));
        v.protector.fail.store(true, Ordering::SeqCst);
        assert!(v.write_auth(auth("user", "replacement-secret")).is_err());
        assert_eq!(fs::read(v.path()).unwrap(), old);
        assert!(!v.directory.join("firebase-session.next").exists());
        v.clear().unwrap();
        let _ = fs::remove_dir_all(&v.directory);
    }
    #[test]
    fn corrupted_or_foreign_store_is_rejected_and_can_be_forgotten() {
        let v = fixture();
        v.write_auth(auth("user", "secret")).unwrap();
        fs::write(v.path(), b"not encrypted JSON").unwrap();
        assert!(v.read_auth().is_err());
        v.clear().unwrap();
        assert_eq!(v.read_auth().unwrap(), None);
        assert!(v.write_auth(auth("../other", "secret")).is_err());
        assert!(v.write_auth(auth("user", "")).is_err());
        assert!(v
            .write_auth(auth("user", "secret").replace("archive-core", "other-app"))
            .is_err());
        assert!(v
            .write_auth(auth("user", "secret").replace("\"key\"", "\"other-key\""))
            .is_err());
        let _ = fs::remove_dir_all(&v.directory);
    }
    #[test]
    fn logout_only_removes_session_and_temp_ciphertext() {
        let v = fixture();
        v.write_auth(auth("user", "secret")).unwrap();
        fs::write(v.directory.join("records.sqlite3"), b"personal records").unwrap();
        fs::write(
            v.directory.join("firebase-session.next"),
            b"interrupted encrypted bytes",
        )
        .unwrap();
        v.clear().unwrap();
        v.clear().unwrap();
        assert_eq!(
            fs::read(v.directory.join("records.sqlite3")).unwrap(),
            b"personal records"
        );
        assert!(!v.directory.join("firebase-session.next").exists());
        let _ = fs::remove_dir_all(&v.directory);
    }
    #[cfg(windows)]
    #[test]
    fn real_current_user_dpapi_roundtrip_and_tamper_rejection() {
        let protection = WindowsProtection;
        let plain = b"test-only-refresh-token";
        let mut encrypted = protection.protect(plain).unwrap();
        assert_ne!(&encrypted, plain);
        assert_eq!(protection.unprotect(&encrypted).unwrap(), plain);
        let last = encrypted.len() - 1;
        encrypted[last] ^= 1;
        assert!(protection.unprotect(&encrypted).is_err());
    }
}

// Recovery payloads use the same current-user DPAPI protection, never plaintext.
pub fn recovery_write(path: &Path, value: &[u8]) -> Result<(), String> {
    if value.len() > 16 * 1024 * 1024 { return Err("복구 초안은 16MB 이하여야 합니다.".into()); }
    let encrypted = WindowsProtection.protect(value)?;
    let parent = path.parent().ok_or("복구 경로 오류")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temp = path.with_extension("next");
    let result = (|| {
        let mut f = fs::File::create(&temp).map_err(|e| e.to_string())?;
        f.write_all(&encrypted).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        drop(f);
        replace(&temp, path)
    })();
    if result.is_err() { let _ = fs::remove_file(temp); }
    result
}
pub fn recovery_read(path: &Path) -> Result<Option<Vec<u8>>, String> {
    if !path.exists() { return Ok(None); }
    let f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    f.take(16 * 1024 * 1024 + 16385).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > 16 * 1024 * 1024 + 16384 { return Err("복구 파일 크기 오류".into()); }
    WindowsProtection.unprotect(&bytes).map(Some)
}

#[cfg(all(test, not(windows)))]
mod recovery_tests {
    use super::*;
    #[test]
    fn unsupported_platform_never_writes_plaintext_recovery() {
        let dir = std::env::temp_dir().join(format!("archive-recovery-{}", std::process::id()));
        let path = dir.join("draft.bin");
        assert!(recovery_read(&path).unwrap().is_none());
        assert!(recovery_write(&path, b"private draft").is_err());
        assert!(!path.exists());
    }
}
