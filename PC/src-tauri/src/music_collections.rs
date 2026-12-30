use archive_media::catalog::{Catalog, Folder};
use base64::Engine;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
#[derive(Default)]
pub struct CollectionsState(pub Mutex<()>);
fn main(w: &tauri::Window) -> Result<(), String> {
    if w.label() == "main" {
        Ok(())
    } else {
        Err("기본 창에서 음악 보관함을 관리하세요.".into())
    }
}
fn config(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("music-collections.json"))
}
pub fn catalog(app: &tauri::AppHandle) -> Result<Catalog, String> {
    Catalog::read(&config(app)?)
}
pub fn external_path(app: &tauri::AppHandle, data: &Value) -> Result<PathBuf, String> {
    let r = &data["externalFile"];
    let s = catalog(app)?;
    let f = s
        .folders
        .iter()
        .find(|f| Some(f.id.as_str()) == r["folderId"].as_str())
        .ok_or("음악 폴더 연결이 없습니다.")?;
    f.resolve(r["relativePath"].as_str().ok_or("음악 경로 오류")?)
}
pub fn cache_art(app: &tauri::AppHandle, data: &mut Value) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    let Some(art) = data["artwork"].as_str().filter(|s| s.starts_with("data:")) else {
        return Ok(());
    };
    let (prefix, value) = art.split_once(',').ok_or("표지 형식 오류")?;
    let ext = match prefix {
        "data:image/jpeg;base64" => "jpg",
        "data:image/png;base64" => "png",
        "data:image/webp;base64" => "webp",
        "data:image/gif;base64" => "gif",
        "data:image/bmp;base64" => "bmp",
        "data:image/avif;base64" => "avif",
        _ => return Err("표지 형식 오류".into()),
    };
    if value.len() > 28*1024*1024 {
        return Err("표지 크기 초과".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(value)
        .map_err(|e| e.to_string())?;
    if bytes.len()>archive_audio::maintenance::ARTWORK_MAX_BYTES || archive_audio::maintenance::artwork_mime(&bytes).is_none() {return Err("표지 크기·형식 오류".into());}
    let name = format!("{:x}.{ext}", Sha256::digest(&bytes));
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("music-art");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&name);
    if !path.exists() {
        let mut temp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
        use std::io::Write;
        temp.write_all(&bytes).map_err(|e| e.to_string())?;
        temp.as_file().sync_all().map_err(|e| e.to_string())?;
        match temp.persist_noclobber(&path) {
            Ok(_) => (),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(e.to_string()),
        }
    }
    data["artworkFile"] = json!(name);
    data.as_object_mut().unwrap().remove("artwork");
    Ok(())
}
pub fn import_library(app: &tauri::AppHandle) -> Result<String, String> {
    Ok(catalog(app)?.import_library_id)
}
#[tauri::command]
pub async fn music_collections(
    window: tauri::Window,
    session: String,
    action: String,
    name: Option<String>,
    id: Option<String>,
) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{app.state::<crate::core::CoreState>().check_music_session(&session)?;let guard=app.state::<CollectionsState>();let _guard=guard.0.lock().map_err(|e|e.to_string())?;let mut s=catalog(&app)?;match action.as_str(){"list"=>(),"create"=>{s.create(name.as_deref().unwrap_or(""))?;},"rename"=>{let name=name.as_deref().unwrap_or("").trim();if name.is_empty()||name.len()>480{return Err("보관함 이름을 확인하세요.".into());}s.collections.iter_mut().find(|c|Some(&c.id)==id.as_ref()).ok_or("보관함 없음")?.name=name.into();},"target"=>{let id=id.ok_or("보관함 선택 필요")?;if !s.collections.iter().any(|c|c.id==id){return Err("보관함 없음".into());}s.import_library_id=id;},"attach"=>{let id=id.ok_or("보관함 선택 필요")?;let Some(file)=app.dialog().file().set_title("복사 없이 등록할 음악 폴더 선택").blocking_pick_folder()else{return Ok(Value::Null);};s.attach(&id,file.into_path().map_err(|e|e.to_string())?)?;},_=>return Err("보관함 동작 오류".into())}app.state::<crate::core::CoreState>().check_music_session(&session)?;if action!="list"{s.save(&config(&app)?)?;let _=app.emit("music:collections",());}let folders=s.folders.iter().map(|f|json!({"id":f.id,"libraryId":f.library_id,"path":f.path,"connected":f.root().is_ok()})).collect::<Vec<_>>();Ok(json!({"collections":s.collections,"folders":folders,"importLibraryId":s.import_library_id}))}).await.map_err(|e|e.to_string())?
}
#[derive(Clone)]
struct Candidate {
    prepared_hash: Option<String>,
    path: PathBuf,
    folder: Folder,
    relative: String,
    size: u64,
    modified: u128,
    session: String,
}
#[derive(Clone)]
struct Reconnect {
    folder_id: String,
    path: PathBuf,
    session: String,
    checks: Vec<(String, i64, String, String, u64)>,
}
#[derive(Default)]
pub struct ExternalState {
    entries: Mutex<HashMap<String, Candidate>>,
    reconnect: Mutex<HashMap<String, Reconnect>>,
}
fn modified(m: &fs::Metadata) -> u128 {
    m.modified()
        .ok()
        .and_then(|v| v.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|v| v.as_nanos())
        .unwrap_or(0)
}
fn skip(m: &fs::Metadata) -> bool {
    if m.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    false
}
#[tauri::command]
pub async fn music_external_scan(
    window: tauri::Window,
    session: String,
    folder_id: String,
) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{let core=app.state::<crate::core::CoreState>();let records=core.music_records(&session)?;let registered:std::collections::HashSet<_>=records.iter().filter(|r|r.data["removedAt"].is_null()&&r.data["externalFile"]["folderId"]==folder_id).filter_map(|r|r.data["externalFile"]["relativePath"].as_str().map(str::to_string)).collect();let f=catalog(&app)?.folders.into_iter().find(|f|f.id==folder_id).ok_or("음악 폴더 없음")?;let root=f.root()?;let mut stack=vec![(root.clone(),0usize)];let mut candidates=HashMap::new();let mut files=vec![];let mut already=0;let mut dirs=0;while let Some((path,depth))=stack.pop(){dirs+=1;if dirs>100000||depth>64{return Err("폴더 깊이/개수 제한 초과".into());}for e in fs::read_dir(path).map_err(|e|e.to_string())?{let e=e.map_err(|e|e.to_string())?;let m=fs::symlink_metadata(e.path()).map_err(|e|e.to_string())?;if skip(&m){continue;}if m.is_dir(){stack.push((e.path(),depth+1));continue;}let p=e.path();if !m.is_file()||!p.extension().is_some_and(|s|["mp3","m4a","wav","ogg","flac","aac"].contains(&s.to_string_lossy().to_lowercase().as_str())){continue;}let path=p.canonicalize().map_err(|e|e.to_string())?;if !path.starts_with(&root){continue;}let relative=path.strip_prefix(&root).unwrap().components().map(|s|s.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");if registered.contains(&relative){already+=1;continue;}if files.len()>=200000{return Err("한 번의 스캔은 20만 파일까지 지원합니다.".into());}let token=uuid::Uuid::new_v4().to_string();files.push(json!({"token":token,"name":path.file_name().unwrap_or_default().to_string_lossy(),"relativePath":relative,"size":m.len(),"external":true}));candidates.insert(token,Candidate{prepared_hash:None,path,folder:f.clone(),relative,size:m.len(),modified:modified(&m),session:session.clone()});}}
core.check_music_session(&session)?;*app.state::<ExternalState>().entries.lock().map_err(|e|e.to_string())?=candidates;Ok(json!({"files":files,"alreadyImported":already}))}).await.map_err(|e|e.to_string())?
}
fn entry(app: &tauri::AppHandle, session: &str, token: &str) -> Result<Candidate, String> {
    app.state::<crate::core::CoreState>()
        .check_music_session(session)?;
    let c = app
        .state::<ExternalState>()
        .entries
        .lock()
        .map_err(|e| e.to_string())?
        .get(token)
        .cloned()
        .ok_or("원본 선택 만료·다시 스캔하세요.")?;
    let current = catalog(app)?
        .folders
        .into_iter()
        .find(|f| f.id == c.folder.id)
        .ok_or("폴더 연결 변경·다시 스캔하세요.")?;
    if current.path != c.folder.path
        || current.stable_path != c.folder.stable_path
        || c.session != session
        || c.folder.resolve(&c.relative)? != c.path
    {
        return Err("음악 경로/세션 변경".into());
    }
    let m = fs::metadata(&c.path).map_err(|e| e.to_string())?;
    if m.len() != c.size || modified(&m) != c.modified {
        return Err("음악 파일 변경·다시 스캔하세요.".into());
    }
    Ok(c)
}
#[tauri::command]
pub async fn music_external_read(
    window: tauri::Window,
    session: String,
    token: String,
    offset: u64,
    length: u64,
) -> Result<String, String> {
    main(&window)?;
    if length > 1048576 {
        return Err("읽기 크기 제한".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::{Read, Seek, SeekFrom};
        let c = entry(&app, &session, &token)?;
        if offset > c.size {
            return Err("읽기 위치 오류".into());
        }
        let mut f = fs::File::open(c.path).map_err(|e| e.to_string())?;
        f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
        let mut bytes = vec![0u8; length.min(c.size - offset) as usize];
        f.read_exact(&mut bytes).map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}
// Compute while the previous record is being saved. Only the short-lived
// scan token holds this result, never a path supplied by a webview.
#[tauri::command]
pub async fn music_external_prepare(window:tauri::Window,session:String,token:String)->Result<(),String>{
    main(&window)?;
    let app=window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(),String> {
        let candidate=entry(&app,&session,&token)?;
        let hash=archive_audio::fingerprint(&candidate.path)?;
        entry(&app,&session,&token)?;
        let state=app.state::<ExternalState>();
        let mut entries=state.entries.lock().map_err(|e|e.to_string())?;
        let item=entries.get_mut(&token).ok_or("다시 스캔하세요.")?;
        item.prepared_hash=Some(hash);
        Ok(())
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn music_external_import(
    window: tauri::Window,
    session: String,
    token: String,
    mut data: Value,
) -> Result<(), String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = app.state::<CollectionsState>();
        let _guard = guard.0.lock().map_err(|e| e.to_string())?;
        if !data.is_object() || data.to_string().len() > 4 * 1024 * 1024 {
            return Err("곡 정보 크기/형식 오류".into());
        }
        uuid::Uuid::parse_str(data["id"].as_str().ok_or("곡 ID 없음")?)
            .map_err(|_| "곡 ID 오류")?;
        let c = entry(&app, &session, &token)?;
        let hash = match &c.prepared_hash {
            Some(value)=>value.clone(),
            None=>archive_audio::fingerprint(&c.path)?,
        };
        entry(&app, &session, &token)?;
        let core = app.state::<crate::core::CoreState>();
        if core.music_external_exists(&session, &c.folder.id, &c.relative)? {
            return Err("이미 등록한 파일입니다.".into());
        }
        for k in ["blob", "fileName", "mediaFile", "importFingerprint"] {
            data.as_object_mut().ok_or("곡 정보 오류")?.remove(k);
        }
        data["externalFile"] = json!({"folderId":c.folder.id,"relativePath":c.relative});
        data["libraryId"] = json!(c.folder.library_id);
        data["contentHash"] = json!(hash);
        data["size"] = json!(c.size);
        cache_art(&app, &mut data)?;
        core.save_music_track(&session, data)?;
        app.state::<ExternalState>()
            .entries
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&token);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn music_missing_files(window: tauri::Window, session: String) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rows = app
            .state::<crate::core::CoreState>()
            .music_records(&session)?;
        let s = catalog(&app)?;
        let folders: HashMap<_, _> = s
            .folders
            .iter()
            .map(|f| (f.id.clone(), f.root().ok()))
            .collect();
        let mut statuses = vec![];
        for r in rows {
            if !r.data["removedAt"].is_null() {
                continue;
            }
            let status = if crate::music_offline::path(&app, &r.data).is_ok() {
                "available"
            } else if let Some(id) = r.data["externalFile"]["folderId"].as_str() {
                match folders.get(id) {
                    Some(Some(root)) => {
                        let rel = archive_media::catalog::relative(
                            r.data["externalFile"]["relativePath"]
                                .as_str()
                                .unwrap_or(""),
                        )?;
                        match fs::metadata(root.join(rel)) {
                            Ok(m) if m.is_file() => "available",
                            Ok(_) => "missing",
                            Err(e) if e.kind() == std::io::ErrorKind::NotFound => "missing",
                            Err(_) => "unreadable",
                        }
                    }
                    _ => "folder-offline",
                }
            } else {
                match crate::music::managed_path(&app, &session, &r.id) {
                    Ok(_) => "available",
                    Err(_) => "unavailable",
                }
            };
            statuses.push(json!({"id":r.id,"status":status}));
        }
        app.state::<crate::core::CoreState>()
            .check_music_session(&session)?;
        Ok(json!(statuses))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn music_folder_reconnect(
    window: tauri::Window,
    session: String,
    folder_id: Option<String>,
    token: Option<String>,
) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{let core=app.state::<crate::core::CoreState>();core.check_music_session(&session)?;let guard=app.state::<CollectionsState>();let _guard=guard.0.lock().map_err(|e|e.to_string())?;if let Some(token)=token{let plan=app.state::<ExternalState>().reconnect.lock().map_err(|e|e.to_string())?.remove(&token).ok_or("다시 연결 미리보기 만료")?;if plan.session!=session{return Err("세션 변경".into());}for(id,revision,rel,hash,size)in &plan.checks{let r=core.music_record(&session,id)?;if r.revision!=*revision{return Err("곡 정보가 변경되었습니다. 다시 검사하세요.".into());}let file=plan.path.join(archive_media::catalog::relative(rel)?);if fs::metadata(&file).map_err(|e|e.to_string())?.len()!=*size||archive_audio::fingerprint(&file)?!=*hash{return Err("다시 연결할 파일이 변경되었습니다.".into());}}let mut s=catalog(&app)?;s.reconnect(&plan.folder_id,plan.path)?;core.check_music_session(&session)?;s.save(&config(&app)?)?;let _=app.emit("music:collections",());return Ok(json!({"applied":true}));}
let folder_id=folder_id.ok_or("폴더 선택 필요")?;let mut f=catalog(&app)?.folders.into_iter().find(|f|f.id==folder_id).ok_or("폴더 없음")?;let Some(p)=app.dialog().file().set_title("같은 음악이 있는 새 폴더 선택·파일 검증 후 연결").blocking_pick_folder()else{return Ok(Value::Null);};let path=p.into_path().map_err(|e|e.to_string())?.canonicalize().map_err(|e|e.to_string())?;f.path=path.clone();f.stable_path=archive_media::catalog::stable(&path);let rows=core.music_records(&session)?;let mut checks=vec![];let mut conflicts=0;for r in rows.into_iter().filter(|r|r.data["removedAt"].is_null()&&r.data["externalFile"]["folderId"]==folder_id){let rel=r.data["externalFile"]["relativePath"].as_str().ok_or("상대 경로 오류")?.to_string();let hash=r.data["contentHash"].as_str().unwrap_or("");let size=r.data["size"].as_u64().unwrap_or(0);if let Ok(p)=f.resolve(&rel){if fs::metadata(&p).map_err(|e|e.to_string())?.len()==size&&archive_audio::fingerprint(&p)?==hash{checks.push((r.id,r.revision,rel,hash.into(),size));continue;}}conflicts+=1;}
let token=uuid::Uuid::new_v4().to_string();if conflicts==0{let external=app.state::<ExternalState>();let mut plans=external.reconnect.lock().map_err(|e|e.to_string())?;plans.clear();plans.insert(token.clone(),Reconnect{folder_id,path:path.clone(),session,checks:checks.clone()});}Ok(json!({"token":if conflicts==0{Some(token)}else{None},"matched":checks.len(),"conflicts":conflicts,"path":path,"applied":false}))}).await.map_err(|e|e.to_string())?
}
