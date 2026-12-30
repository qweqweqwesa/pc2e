//! Archive UI adapter for LocalSend core v1.19.1. No external process.
mod blocks;
use localsend::{http::{server::{start_with_port,ServerConfigV2,TlsConfig,
    common::save::FileUploadTarget,v2::{PrepareUploadDecisionV2 as Decision,ServerEventV2 as Event},
    web::{WebDownloadConfig,WebDownloadEvent as WebEvent,WebMode,WebConfig}},
    state::ClientInfo},model::transfer::{FileDto,FileContent}};
use tokio::sync::{mpsc,oneshot};
use base64::{engine::general_purpose::STANDARD,Engine};
use std::{collections::HashMap,net::Ipv4Addr,sync::{atomic::{AtomicU64,Ordering},Arc,Mutex},time::Duration};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use serde_json::{Value,json};
const QUEUE:u64=49152;
static GENERATION:AtomicU64=AtomicU64::new(0);
fn allowed(w:&tauri::Window)->Result<(),String>{
    if w.label()=="main"{Ok(())}else{Err("기본 창에서만 연결할 수 있습니다.".into())}
}
fn addresses()->Result<Vec<Ipv4Addr>,String>{
    Ok(if_addrs::get_if_addrs().map_err(|e|e.to_string())?.into_iter().filter_map(|v|match v.ip(){
        std::net::IpAddr::V4(ip) if ip.is_private()=>Some(ip),_=>None
    }).collect())
}
#[tauri::command]
pub fn lan_addresses(window:tauri::Window)->Result<Vec<Ipv4Addr>,String>{allowed(&window)?;addresses()}


#[derive(Default)]
struct State {
    profile:Value,outgoing:Value,incoming:Value,count:usize,status:String,
    pending:Option<(String,String,oneshot::Sender<bool>)>,
    last_sync:Option<std::time::Instant>,
    stop:Option<oneshot::Sender<()>>,
}
static ACTIVE:Mutex<Option<(u64,Arc<Mutex<State>>)>>=Mutex::new(None);
fn close(){
    GENERATION.fetch_add(1,Ordering::SeqCst);
    if let Some((_,s))=ACTIVE.lock().unwrap().take(){
        if let Some(stop)=s.lock().unwrap().stop.take(){let _=stop.send(());}
    }
}
#[tauri::command]
pub fn lan_stop(window:tauri::Window)->Result<(),String>{allowed(&window)?;close();Ok(())}
#[tauri::command]
pub fn lan_state(window:tauri::Window,profile:Option<Value>,queue:Option<Value>,decision:Option<bool>,request:Option<String>)->Result<Value,String>{
    allowed(&window)?;
    let active=ACTIVE.lock().unwrap();
    let (_,state)=active.as_ref().ok_or("먼저 기기를 연결하세요.")?;
    let mut st=state.lock().unwrap();
    if let Some(p)=profile{
        if !p.is_object()||p.to_string().len()>4096{return Err("화면 설정 크기 오류".into())}
        st.profile=p;
    }
    if let Some(q)=queue {st.outgoing=q}
    if let Some(accept)=decision{
        if st.pending.as_ref().map(|p|&p.0)==request.as_ref(){
            if let Some((_,_,tx))=st.pending.take(){let _=tx.send(accept);}
        }
    }
    Ok(json!({"queue":st.incoming,"count":st.count,"status":st.status,
        "pending":st.pending.as_ref().map(|p|json!({"id":p.0,"text":p.1}))}))
}
fn dto(id:String,file_name:String,size:u64)->FileDto{
    FileDto{id,file_name,size,file_type:"application/octet-stream".into(),sha256:None,metadata:None,preview:None}
}
fn private(ip:std::net::IpAddr)->bool{matches!(ip,std::net::IpAddr::V4(a) if a.is_private())}
#[tauri::command]
pub async fn lan_offer(window:tauri::Window,app:tauri::AppHandle,ip:Ipv4Addr,send:bool,receive:bool,sync_folder:bool,tracks:Vec<String>,session:String)->Result<Value,String>{
    allowed(&window)?;
    if !addresses()?.contains(&ip){return Err("사설 IPv4 주소가 필요합니다.".into())}
    close();
    let generation=GENERATION.load(Ordering::SeqCst);
    let mut paths=Vec::new();
    if send{
        let Some(items)=app.dialog().file().blocking_pick_files() else{return Ok(Value::Null)};
        for item in items{paths.push(item.into_path().map_err(|e|e.to_string())?)}
    }else if !tracks.is_empty(){
        let core=app.state::<crate::core::CoreState>();
        let library=app.state::<crate::music::MusicState>();
        for id in tracks.iter().take(500){paths.push(crate::music::resolve_track_path(&app,&core,&library,&session,id)?)}
    }
    if paths.len()>500{return Err("한 번에 최대 500개까지 선택하세요.".into())}
    let mut files=HashMap::new();
    let mut total=0u64;
    let mut names=Vec::new();
    for (i,path) in paths.iter().enumerate(){
        let name=path.file_name().and_then(|n|n.to_str()).ok_or("파일명 오류")?;
        let meta=path.metadata().map_err(|e|e.to_string())?;
        if !meta.is_file()||meta.len()>1<<36||name.len()>220{return Err(format!("파일 확인 · {name}"))}
        total+=meta.len();names.push(name.to_string());
        files.insert(i.to_string(),dto(i.to_string(),name.into(),meta.len()));
    }
    files.insert("queue".into(),dto("queue".into(),"archive-queue.json".into(),QUEUE));
    let folder=if receive{
        let dir=app.path().download_dir().map_err(|e|e.to_string())?.join(format!("Archive-{}",uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).map_err(|e|e.to_string())?;
        Some(dir)
    }else{None};
    let downloads_root=app.path().download_dir().map_err(|e|e.to_string())?;
    let sync_root=sync_folder.then(||downloads_root.join("Archive Sync"));
    let cert=tokio::task::spawn_blocking(localsend::crypto::cert::generate_self_signed).await.map_err(|e|e.to_string())?.map_err(|e|e.to_string())?;
    let fingerprint=cert.fingerprint.clone();
    let pin=format!("{:08}",uuid::Uuid::new_v4().as_u128()%100000000);
    let (tx,mut rx)=mpsc::channel::<Event>(16);
    let (web,mut downloads)=mpsc::channel::<WebEvent>(16);
    let (stop,shutdown)=oneshot::channel();
    let (end,mut done)=oneshot::channel();
    let state=Arc::new(Mutex::new(State{stop:Some(end),..Default::default()}));
    let handle=start_with_port(0,Some(TlsConfig{cert:cert.certificate_pem,private_key:cert.private_key_pem}),
        ClientInfo{alias:"Archive PC".into(),version:"2.2".into(),device_model:Some("Windows".into()),device_type:None,token:fingerprint.clone()},
        None,Some(ServerConfigV2{pin:Some(pin.clone()),verify_checksums:true,event_tx:tx}),
        WebConfig{mode:WebMode::Download(WebDownloadConfig{files,pin:Some(pin.clone()),event_tx:web}),..Default::default()},shutdown)
        .await.map_err(|e|e.to_string())?;
    let port=handle.port();
    let code=json!({"v":3,"ip":ip,"port":port,"pin":pin,"fingerprint":fingerprint,"receive":receive}).to_string();
    let svg=qrcode::QrCode::new(code.as_bytes()).map_err(|e|e.to_string())?.render::<qrcode::render::svg::Color>().min_dimensions(320,320).build();
    {
        let mut active=ACTIVE.lock().unwrap();
        if generation!=GENERATION.load(Ordering::SeqCst){return Ok(Value::Null)}
        *active=Some((generation,state.clone()));
    }
    let bridge=blocks::start(generation,state.clone(),paths.clone(),folder.clone(),downloads_root,sync_root.clone());
    let dir=folder.clone();
    let fp=fingerprint.clone();
    let discovery=mdns_sd::ServiceDaemon::new().ok().and_then(|daemon|{
        let label=format!("Archive-{}",&fp[..8]);
        let addr=ip.to_string();
        let props=[("fp",fp.as_str()),("ip",addr.as_str()),("rx",if receive{"1"}else{"0"})];
        let service=mdns_sd::ServiceInfo::new("_archive-lan._tcp.local.",&label,&format!("{label}.local."),ip.to_string().as_str(),port,&props[..]).ok()?;
        let name=service.get_fullname().to_string();
        daemon.register(service).ok()?;
        Some((daemon,name))
    });
    let visible=discovery.is_some();
    tokio::spawn(async move{
        let timeout=tokio::time::sleep(Duration::from_secs(1800));
        tokio::pin!(timeout);
        let mut serial=0usize;
        loop{
            tokio::select! {
                _=&mut done=>break,
                _=&mut timeout=>{
                    let last=state.lock().unwrap().last_sync;
                    let Some(last)=last else{break};
                    let Some(remaining)=Duration::from_secs(1800).checked_sub(last.elapsed()) else{break};
                    timeout.as_mut().reset(tokio::time::Instant::now()+remaining);
                },
                event=downloads.recv()=>match event{
                    Some(WebEvent::ArchiveBlock{body,reply})=>{
                        if let Err(err)=bridge.try_send((body,reply)){
                            let (_,reply)=err.into_inner();let _=reply.send(Err("다른 전송이 진행 중입니다.".into()));
                        }
                    }
                    Some(WebEvent::PrepareDownload{ip,decision_tx,..})=>{let _=decision_tx.send(private(ip.ip));}
                    Some(WebEvent::FileDownload{file_id,content_tx,..})=>{
                        if file_id=="queue"{
                            let mut data=state.lock().unwrap().outgoing.to_string().into_bytes();
                            if data.len()>QUEUE as usize{continue}
                            data.resize(QUEUE as usize,b' ');
                            let (t,r)=mpsc::channel(1);
                            let _=t.try_send(bytes::Bytes::from(data));
                            let _=content_tx.send(FileContent::Stream(r));
                        }else if let Some(path)=file_id.parse::<usize>().ok().and_then(|i|paths.get(i)){
                            let _=content_tx.send(FileContent::Path(path.clone()));
                        }
                    }
                    None=>break,
                    _=>{}
                },
                event=rx.recv()=>match event{
                    Some(Event::PrepareUpload{session_id,ip,files,decision_tx,..})=>{
                        let is_queue=files.len()==1&&files.get("queue").is_some_and(|f|f.size<=QUEUE);
                        let valid=private(ip.ip)&&!files.is_empty()&&files.len()<=500&&
                            (is_queue||(receive&&!files.contains_key("queue")&&files.values().all(|f|f.size<=1<<36&&f.file_name.len()<=180)&&files.values().map(|f|f.size).sum::<u64>()<=1<<37));
                        if !valid{let _=decision_tx.send(Decision::Decline);continue}
                        let (answer,result)=oneshot::channel();
                        let mut st=state.lock().unwrap();
                        if st.pending.is_some(){let _=decision_tx.send(Decision::Decline);continue}
                        let summary=if is_queue{"이어 듣기 목록".to_string()}else{format!("{}개 · {:.1} MiB · {}",files.len(),files.values().map(|f|f.size).sum::<u64>() as f64/1048576.0,files.values().take(4).map(|f|f.file_name.as_str()).collect::<Vec<_>>().join(", "))};
                        st.pending=Some((session_id.clone(),format!("{ip} · {summary}"),answer));
                        let shared=state.clone();
                        tokio::spawn(async move{
                            let accepted=matches!(tokio::time::timeout(Duration::from_secs(55),result).await,Ok(Ok(true)));
                            let mut st=shared.lock().unwrap();
                            if st.pending.as_ref().is_some_and(|p|p.0==session_id){st.pending=None}
                            let _=decision_tx.send(if accepted&&generation==GENERATION.load(Ordering::SeqCst){Decision::Accept(files.into_keys().collect())}else{Decision::Decline});
                        });
                    }
                    Some(Event::PrepareUploadAborted{session_id,..})=>{
                        let mut st=state.lock().unwrap();
                        if st.pending.as_ref().is_some_and(|p|p.0==session_id){st.pending=None}
                    }
                    Some(Event::FileUpload{file_id,file,target_tx,..})=>{
                        let shared=state.clone();
                        if file_id=="queue"{
                            let (binary_tx,mut r)=mpsc::channel::<bytes::Bytes>(4);
                            let (ack,result_rx)=oneshot::channel();
                            let _=target_tx.send(FileUploadTarget::Stream{binary_tx,result_rx});
                            tokio::spawn(async move{
                                let mut data=Vec::new();
                                while let Some(chunk)=r.recv().await{if data.len()+chunk.len()>QUEUE as usize{return}data.extend_from_slice(&chunk)}
                                if let Ok(q)=serde_json::from_slice::<Value>(&data){shared.lock().unwrap().incoming=q;let _=ack.send(Ok(()));}
                            });
                        }else if let Some(folder)=&dir{
                            serial+=1;
                            let name=localsend::util::filename::sanitize(&file.file_name,localsend::util::filename::Rules::Windows);
                            let path=folder.join(format!("{:04}-{}",serial,name));
                            if path.exists(){continue}
                            state.lock().unwrap().status=format!("수신 중 · {name}");
                            let (result_tx,r)=oneshot::channel();
                            let (progress_tx,mut updates)=mpsc::channel::<u64>(8);
                            let temp=folder.join(format!("{}.part",uuid::Uuid::new_v4()));
                            let _=target_tx.send(FileUploadTarget::Path{path:temp.clone(),result_tx,progress_tx:Some(progress_tx)});
                            tokio::spawn(async move{
                                while let Some(written)=updates.recv().await{
                                    shared.lock().unwrap().status=format!("수신 중 · {name} · {}%",written.saturating_mul(100)/file.size.max(1));
                                }
                                let ok=matches!(r.await,Ok(Ok(())))&&!path.exists()&&std::fs::rename(&temp,&path).is_ok();
                                if !ok{let _=std::fs::remove_file(&temp);}
                                let mut s=shared.lock().unwrap();
                                if ok{s.count+=1;s.status="저장 완료".into()}else{s.status="수신 실패".into()}
                            });
                        }
                    }
                    None=>break,
                    _=>{}
                }
            }
        }
        if GENERATION.load(Ordering::SeqCst)==generation{let _=GENERATION.compare_exchange(generation,generation+1,Ordering::SeqCst,Ordering::SeqCst);}
        let _=stop.send(());
        if let Some((daemon,name))=discovery{let _=daemon.unregister(&name);let _=daemon.shutdown();}
        let mut active=ACTIVE.lock().unwrap();
        if active.as_ref().is_some_and(|a|a.0==generation){active.take();}
    });
    Ok(json!({"image":format!("data:image/svg+xml;base64,{}",STANDARD.encode(svg)),"names":names,"syncRoot":sync_root,"size":total,"folder":folder,"pin":pin,"fingerprint":fingerprint,"visible":visible}))
}
