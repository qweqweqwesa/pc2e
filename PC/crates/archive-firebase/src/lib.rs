//! Installed-client Google PKCE flow. Firebase validates the
//! returned Google credential; decoding claims here alone does not authenticate a user.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use url::Url;

pub type Result<T> = std::result::Result<T, String>;
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub api_key: String,
    pub project_id: String,
    pub desktop_client_id: String,
}
pub fn config() -> Config {
    serde_json::from_str(include_str!("../../../config/firebase-public.json"))
        .expect("bundled Firebase config")
}
#[derive(Clone, Serialize, Deserialize)]
pub struct DesktopMetadata {
    pub client_id: String,
    pub client_secret: String,
}
impl DesktopMetadata {
    pub fn parse(text: &str) -> Result<Self> {
        if text.len() > 65536 {
            return Err("Desktop JSON은 64KB 이하여야 합니다.".into());
        }
        let root: Value =
            serde_json::from_str(text).map_err(|_| "올바른 Google Desktop JSON이 아닙니다.")?;
        if root.get("type").is_some() || root.get("web").is_some() {
            return Err("Google Desktop 앱 JSON을 선택하세요. 서비스 계정과 Web client는 사용할 수 없습니다.".into());
        }
        let metadata: Self = serde_json::from_value(
            root.get("installed")
                .cloned()
                .ok_or("installed 형식의 Desktop JSON이 필요합니다.")?,
        )
        .map_err(|_| "Desktop Client ID와 client_secret이 필요합니다.")?;
        if metadata.client_id != config().desktop_client_id
            || metadata.client_secret.trim().is_empty()
            || metadata.client_secret.len() > 1024
        {
            return Err("원본과 일치하는 Desktop 클라이언트 JSON이 필요합니다.".into());
        }
        Ok(metadata)
    }
    pub fn json(&self) -> String {
        serde_json::json!({"installed":self}).to_string()
    }
}
/// Embedded Google *installed-app* OAuth configuration for the Windows desktop
/// client. This is a public/native-client credential, not a server-side secret:
/// anyone with the distributed executable can recover it. Never bundle a
/// service-account key or a Web OAuth client secret here.
pub fn bundled_desktop_metadata() -> Result<DesktopMetadata> {
    DesktopMetadata::parse(include_str!("../../../config/google-desktop-oauth.json"))
}

fn random() -> String {
    let mut b = [0u8; 32];
    OsRng.fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}
fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub struct LoginFlow {
    listener: TcpListener,
    metadata: DesktopMetadata,
    pub id: String,
    state: String,
    nonce: String,
    verifier: String,
    redirect: String,
    pub cancelled: Arc<AtomicBool>,
    created: Instant,
}
impl LoginFlow {
    pub fn new(metadata: DesktopMetadata) -> Result<Self> {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .map_err(|_| "로컬 로그인 수신기를 열지 못했습니다.")?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "로컬 수신기 설정 실패")?;
        let redirect = format!(
            "http://127.0.0.1:{}/",
            listener
                .local_addr()
                .map_err(|_| "로컬 주소 확인 실패")?
                .port()
        );
        Ok(Self {
            listener,
            metadata,
            id: random(),
            state: random(),
            nonce: random(),
            verifier: random(),
            redirect,
            cancelled: Arc::new(AtomicBool::new(false)),
            created: Instant::now(),
        })
    }
    pub fn authorization_url(&self) -> String {
        let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        url.query_pairs_mut().extend_pairs([
            ("client_id", self.metadata.client_id.as_str()),
            ("redirect_uri", self.redirect.as_str()),
            ("response_type", "code"),
            ("scope", "openid email profile"),
            ("code_challenge", challenge(&self.verifier).as_str()),
            ("code_challenge_method", "S256"),
            ("state", self.state.as_str()),
            ("nonce", self.nonce.as_str()),
            ("prompt", "select_account"),
        ]);
        url.into()
    }
    pub fn finish(self) -> Result<String> {
        let code = self.wait_for_code()?;
        if self.cancelled.load(Ordering::SeqCst) {
            return Err("로그인을 취소했습니다.".into());
        }
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "로그인 연결 준비 실패")?;
        let response = client
            .post("https://oauth2.googleapis.com/token")
            .form(&[
                ("client_id", self.metadata.client_id.as_str()),
                ("client_secret", self.metadata.client_secret.as_str()),
                ("code", code.as_str()),
                ("code_verifier", self.verifier.as_str()),
                ("redirect_uri", self.redirect.as_str()),
                ("grant_type", "authorization_code"),
            ])
            .send()
            .map_err(|_| "Google 토큰 교환 연결에 실패했습니다. 네트워크를 확인하세요.")?;
        if !response.status().is_success() {
            return Err(format!(
                "Google 토큰 교환 실패 (HTTP {}). Desktop JSON과 클라이언트 설정을 확인하세요.",
                response.status().as_u16()
            ));
        }
        let mut body = Vec::new();
        response
            .take(1024 * 1024 + 1)
            .read_to_end(&mut body)
            .map_err(|_| "Google 응답 읽기 실패")?;
        if body.len() > 1024 * 1024 {
            return Err("Google 응답 크기 초과".into());
        }
        let json: Value =
            serde_json::from_slice(&body).map_err(|_| "Google 로그인 응답 형식 오류")?;
        let token = json
            .get("id_token")
            .and_then(Value::as_str)
            .ok_or("Google ID 토큰이 없습니다.")?;
        validate_google_claims(token, &self.nonce)?;
        if self.cancelled.load(Ordering::SeqCst) {
            return Err("로그인을 취소했습니다.".into());
        }
        Ok(token.into())
    }
    fn wait_for_code(&self) -> Result<String> {
        while self.created.elapsed() < Duration::from_secs(180) {
            if self.cancelled.load(Ordering::SeqCst) {
                return Err("로그인을 취소했습니다.".into());
            }
            match self.listener.accept() {
                Ok((mut stream, peer)) => {
                    if !peer.ip().is_loopback() {
                        continue;
                    }
                    // Winsock accepts can inherit the listener's nonblocking mode.
                    stream.set_nonblocking(false).map_err(|_| "로컬 로그인 읽기 모드 설정 실패")?;
                    stream.set_read_timeout(Some(Duration::from_secs(1))).map_err(|_| "로컬 로그인 읽기 제한 설정 실패")?;
                    stream.set_write_timeout(Some(Duration::from_secs(1))).map_err(|_| "로컬 로그인 응답 제한 설정 실패")?;
                    let parsed = read_headers(&mut stream)
                        .and_then(|text| parse_callback(&text, &self.redirect, &self.state));
                    match parsed {
                        Ok(Callback::Code(code)) => {
                            respond(&mut stream, true);
                            return Ok(code);
                        }
                        Ok(Callback::Denied) => {
                            respond(&mut stream, true);
                            return Err("Google 로그인이 취소되었습니다.".into());
                        }
                        Err(_) => respond(&mut stream, false),
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(50))
                }
                Err(_) => return Err("로컬 로그인 연결이 종료되었습니다.".into()),
            }
        }
        Err("Google 로그인 제한 시간 3분이 지났습니다. 다시 시도하세요.".into())
    }
}
fn read_headers(stream: &mut TcpStream) -> Result<String> {
    let started = Instant::now();
    let mut data = Vec::new();
    let mut byte = [0u8; 1];
    while data.len() < 8192 {
        if started.elapsed() > Duration::from_secs(3) {
            return Err("콜백 읽기 제한 시간 초과".into());
        }
        stream
            .read_exact(&mut byte)
            .map_err(|_| "콜백 요청 읽기 실패")?;
        data.push(byte[0]);
        if data.ends_with(b"\r\n\r\n") {
            return String::from_utf8(data).map_err(|_| "콜백 인코딩 오류".into());
        }
    }
    Err("콜백 요청 크기 초과".into())
}
#[derive(Debug, PartialEq)]
enum Callback {
    Code(String),
    Denied,
}
fn parse_callback(text: &str, redirect: &str, state: &str) -> Result<Callback> {
    if text.len() > 8192 {
        return Err("콜백 요청 크기 초과".into());
    }
    let mut lines = text.split("\r\n");
    let first = lines
        .next()
        .ok_or("콜백 요청 오류")?
        .split_whitespace()
        .collect::<Vec<_>>();
    if first.len() != 3
        || first[0] != "GET"
        || !matches!(first[2], "HTTP/1.1" | "HTTP/1.0")
        || !first[1].starts_with('/')
        || first[1].starts_with("//")
    {
        return Err("콜백 경로 오류".into());
    }
    let base = Url::parse(redirect).map_err(|_| "콜백 기준 주소 오류")?;
    let host = base.authority();
    let hosts = lines
        .filter_map(|l| l.split_once(':'))
        .filter(|(k, _)| k.eq_ignore_ascii_case("host"))
        .map(|(_, v)| v.trim().to_owned())
        .collect::<Vec<_>>();
    if hosts.len() != 1 || hosts[0] != host {
        return Err("콜백 Host 오류".into());
    }
    let target = base.join(first[1]).map_err(|_| "콜백 주소 오류")?;
    if target.origin() != base.origin() || target.path() != "/" || target.fragment().is_some() {
        return Err("콜백 주소 불일치".into());
    }
    let pairs = target.query_pairs().collect::<Vec<_>>();
    let values = |key: &str| {
        pairs
            .iter()
            .filter(|(k, _)| k == key)
            .map(|(_, v)| v.as_ref())
            .collect::<Vec<_>>()
    };
    let states = values("state");
    if states.len() != 1 || states[0] != state {
        return Err("콜백 state 불일치".into());
    }
    let errors = values("error");
    let codes = values("code");
    if errors.len() == 1 && codes.is_empty() {
        return Ok(Callback::Denied);
    }
    if codes.len() != 1 || !errors.is_empty() || codes[0].is_empty() {
        return Err("콜백 code 오류".into());
    }
    Ok(Callback::Code(codes[0].into()))
}
fn respond(stream: &mut TcpStream, ok: bool) {
    let body = if ok {
        "<!doctype html><meta charset=utf-8><title>Archive</title><p>Archive 앱으로 돌아가세요.</p>"
    } else {
        "Invalid callback"
    };
    let response=format!("HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; frame-ancestors 'none'\r\nConnection: close\r\n\r\n{}",if ok {"200 OK"}else{"400 Bad Request"},body.len(),body);
    if stream.write_all(response.as_bytes()).is_ok() {
        let _ = stream.shutdown(std::net::Shutdown::Write);
    }
}
fn validate_google_claims(token: &str, nonce: &str) -> Result<()> {
    if token.len() > 65536 {
        return Err("Google ID 토큰 크기 오류".into());
    }
    let parts = token.split('.').collect::<Vec<_>>();
    if parts.len() != 3 {
        return Err("Google ID 토큰 형식 오류".into());
    }
    let payload = URL_SAFE_NO_PAD
        .decode(parts[1])
        .map_err(|_| "Google ID 토큰 인코딩 오류")?;
    let claims: Value = serde_json::from_slice(&payload).map_err(|_| "Google ID 토큰 내용 오류")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "시스템 시간 오류")?
        .as_secs();
    if claims["aud"].as_str() != Some(config().desktop_client_id.as_str())
        || claims["nonce"].as_str() != Some(nonce)
        || !matches!(
            claims["iss"].as_str(),
            Some("accounts.google.com" | "https://accounts.google.com")
        )
        || claims["exp"].as_u64().unwrap_or(0) <= now
    {
        return Err("Google ID 토큰의 대상·nonce·발급자·만료 시간을 확인하지 못했습니다.".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn metadata() -> DesktopMetadata {
        DesktopMetadata {
            client_id: config().desktop_client_id,
            client_secret: "test-only-not-a-real-secret".into(),
        }
    }
    #[test]
    fn bundled_desktop_oauth_matches_public_client_id() {
        let bundled = bundled_desktop_metadata().expect("valid bundled desktop OAuth settings");
        assert_eq!(bundled.client_id, config().desktop_client_id);
        assert!(!bundled.client_secret.is_empty());
        assert!(LoginFlow::new(bundled).is_ok());
    }
    #[test]
    fn pkce_matches_rfc7636() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }
    #[test]
    fn desktop_json_rejects_other_client_and_service_account() {
        assert!(DesktopMetadata::parse("{\"type\":\"service_account\"}").is_err());
        assert!(DesktopMetadata::parse(
            "{\"installed\":{\"client_id\":\"wrong\",\"client_secret\":\"x\"}}"
        )
        .is_err());
        assert!(DesktopMetadata::parse(&metadata().json()).is_ok());
    }
    #[test]
    fn callback_checks_host_state_duplicates_and_path() {
        let valid = "GET /?code=abc&state=xyz HTTP/1.1\r\nHost: 127.0.0.1:1234\r\n\r\n";
        assert_eq!(
            parse_callback(valid, "http://127.0.0.1:1234/", "xyz").unwrap(),
            Callback::Code("abc".into())
        );
        for bad in [
            valid.replace("state=xyz", "state=wrong"),
            valid.replace("code=abc", "code=abc&code=def"),
            valid.replace("Host: 127.0.0.1:1234", "Host: evil.example"),
            valid.replace("GET /?", "GET /other?"),
            valid.replace("Host:", "Host: evil\r\nHost:"),
        ] {
            assert!(parse_callback(&bad, "http://127.0.0.1:1234/", "xyz").is_err());
        }
    }
    #[test]
    fn flow_binds_loopback_and_cancels_without_network() {
        let flow = LoginFlow::new(metadata()).unwrap();
        let url = Url::parse(&flow.authorization_url()).unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        assert!(flow.redirect.starts_with("http://127.0.0.1:"));
        flow.cancelled.store(true, Ordering::SeqCst);
        assert!(flow.finish().is_err());
    }
    #[test]
    fn real_loopback_callback_returns_code_without_external_network() {
        let flow = LoginFlow::new(metadata()).unwrap();
        let address = flow.listener.local_addr().unwrap();
        let state = flow.state.clone();
        let handle = std::thread::spawn(move || flow.wait_for_code());
        let mut client = TcpStream::connect(address).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        write!(
            client,
            "GET /?code=test-code&state={} HTTP/1.1\r\nHost: {}\r\n\r\n",
            state, address
        )
        .unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 200"));
        assert!(response.contains("Cache-Control: no-store"));
        assert!(!response.contains("test-code"));
        assert_eq!(handle.join().unwrap().unwrap(), "test-code");
    }
    #[test]
    fn fragmented_loopback_request_waits_for_complete_headers() {
        let flow = LoginFlow::new(metadata()).unwrap();
        let address = flow.listener.local_addr().unwrap();
        let state = flow.state.clone();
        let handle = std::thread::spawn(move || flow.wait_for_code());
        let mut client = TcpStream::connect(address).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        // Force accept before any bytes arrive, then split the header terminator.
        std::thread::sleep(Duration::from_millis(150));
        write!(client,"GET /?code=fragmented&state={} HTTP/1.1\r\nHost: {}\r\n",state,address).unwrap();
        std::thread::sleep(Duration::from_millis(150));
        client.write_all(b"\r\n").unwrap();
        let mut response=String::new();
        client.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 200"));
        let (headers,body)=response.split_once("\r\n\r\n").unwrap();
        let length=headers.lines().find_map(|line|line.strip_prefix("Content-Length: ")).unwrap().parse::<usize>().unwrap();
        assert_eq!(body.len(),length);
        assert!(!response.contains("fragmented"));
        assert_eq!(handle.join().unwrap().unwrap(),"fragmented");
    }
    #[test]
    fn invalid_callback_does_not_end_loopback_listener() {
        let flow=LoginFlow::new(metadata()).unwrap();
        let address=flow.listener.local_addr().unwrap();
        let state=flow.state.clone();
        let handle=std::thread::spawn(move||flow.wait_for_code());
        for (incoming,status) in [("wrong-state","400"),(state.as_str(),"200")] {
            let mut client=TcpStream::connect(address).unwrap();
            client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            write!(client,"GET /?code=valid-code&state={} HTTP/1.1\r\nHost: {}\r\n\r\n",incoming,address).unwrap();
            let mut response=String::new();client.read_to_string(&mut response).unwrap();
            assert!(response.starts_with(&format!("HTTP/1.1 {}",status)));
            assert!(!response.contains("valid-code"));
        }
        assert_eq!(handle.join().unwrap().unwrap(),"valid-code");
    }
    #[test]
    fn claims_check_nonce_audience_and_expiry_before_firebase_exchange() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let mut payload = serde_json::json!({"aud":config().desktop_client_id,"nonce":"n","iss":"https://accounts.google.com","exp":now+60});
        let token =
            |v: &Value| format!("header.{}.signature", URL_SAFE_NO_PAD.encode(v.to_string()));
        assert!(validate_google_claims(&token(&payload), "n").is_ok());
        assert!(validate_google_claims(&token(&payload), "wrong").is_err());
        payload["exp"] = Value::from(0);
        assert!(validate_google_claims(&token(&payload), "n").is_err());
    }
}

#[derive(Clone)]
pub struct VerifiedAccount {
    pub uid: String,
    pub expires: u64,
}
pub fn verify_firebase_token(token: &str) -> Result<VerifiedAccount> {
    if token.len() > 65536 {
        return Err("Firebase 토큰 크기 오류".into());
    }
    let parts = token.split('.').collect::<Vec<_>>();
    if parts.len() != 3 {
        return Err("Firebase 토큰 형식 오류".into());
    }
    let claims: Value = serde_json::from_slice(
        &URL_SAFE_NO_PAD
            .decode(parts[1])
            .map_err(|_| "Firebase 토큰 형식 오류")?,
    )
    .map_err(|_| "Firebase 토큰 형식 오류")?;
    let config = config();
    let issuer = format!("https://securetoken.google.com/{}", config.project_id);
    let uid = claims["sub"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 128)
        .ok_or("Firebase 계정 식별자 오류")?;
    let expires = claims["exp"].as_u64().ok_or("Firebase 만료 시간 오류")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "시스템 시간 오류")?
        .as_secs();
    if claims["aud"].as_str() != Some(&config.project_id)
        || claims["iss"].as_str() != Some(&issuer)
        || expires <= now
    {
        return Err("다른 프로젝트이거나 만료된 Firebase 로그인입니다.".into());
    }
    // Online Auth API verification is required; decoded claims alone never activate a scope.
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "인증 연결 준비 실패")?;
    let response = client
        .post(format!(
            "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={}",
            config.api_key
        ))
        .json(&serde_json::json!({"idToken":token}))
        .send()
        .map_err(|_| "Firebase 로그인 검증 연결에 실패했습니다.")?;
    if !response.status().is_success() {
        return Err("Firebase 로그인 검증에 실패했습니다. 다시 로그인하세요.".into());
    }
    let mut body = Vec::new();
    response
        .take(1024 * 1024 + 1)
        .read_to_end(&mut body)
        .map_err(|_| "인증 응답 읽기 실패")?;
    if body.len() > 1024 * 1024 {
        return Err("인증 응답 크기 초과".into());
    }
    let data: Value = serde_json::from_slice(&body).map_err(|_| "인증 응답 형식 오류")?;
    if data["users"].as_array().map(Vec::len) != Some(1)
        || data["users"][0]["localId"].as_str() != Some(uid)
        || data["users"][0]["disabled"].as_bool() == Some(true)
    {
        return Err("검증된 Firebase 계정과 일치하지 않습니다.".into());
    }
    Ok(VerifiedAccount {
        uid: uid.into(),
        expires,
    })
}
