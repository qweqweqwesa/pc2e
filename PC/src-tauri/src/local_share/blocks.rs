//! Archive resumable blocks, serialized per paired session.
use super::{State,GENERATION,Ordering,Arc,Mutex,Value,json,mpsc,oneshot};
use anyhow::{ensure,Context,Result};
use sha2::{Digest,Sha256};
use std::{collections::HashMap,fs::{self,File,OpenOptions},path::{Path,PathBuf},io::{Read,Write,Seek,SeekFrom},time::{SystemTime,Duration}};
use uuid::Uuid;

type Message=(bytes::Bytes,oneshot::Sender<std::result::Result<Vec<u8>,String>>);
const UNIT:u64=4*1024*1024;
type Cache=HashMap<PathBuf,(u64,SystemTime,String)>;
#[derive(serde::Deserialize,Clone)]
struct Item {name:String,size:u64,hash:String}
fn ok_digest(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit())}
fn safe(name:&str)->bool{
    !name.is_empty()&&name.len()<=1024&&name.split('/').count()<=32&&name.split('/').all(|s|
        !s.is_empty()&&!s.starts_with('.')&&s.len()<=220&&
        localsend::util::filename::is_valid(s,localsend::util::filename::Rules::Windows)
        &&!s.contains('\\')&&!s.contains(':'))
}
fn plain(p:&Path)->Result<()>{
    let m=fs::symlink_metadata(p)?;
    ensure!(!m.file_type().is_symlink(),"링크는 사용할 수 없습니다.");
    #[cfg(windows)] {
        use std::os::windows::fs::MetadataExt;
        ensure!(m.file_attributes()&0x400==0,"연결 폴더는 제외됩니다.");
    }
    Ok(())
}
fn directory(p:&Path)->Result<()>{
    if !p.try_exists()?{fs::create_dir(p)?}
    plain(p)?;ensure!(p.is_dir(),"폴더가 아닙니다.");Ok(())
}
fn resolve(root:&Path,name:&str)->Result<PathBuf>{
    ensure!(safe(name),"지원하지 않는 경로");
    directory(root)?;
    let mut path=root.to_owned();
    let mut parts=name.split('/').peekable();
    while let Some(piece)=parts.next(){
        path.push(piece);
        if parts.peek().is_some(){directory(&path)?}
    }
    if path.try_exists()?{plain(&path)?;ensure!(path.is_file(),"폴더 이름 충돌")}
    Ok(path)
}
fn digest(path:&Path,cache:&mut Cache)->Result<String>{
    plain(path)?;
    let mut f=File::open(path)?;
    let m=f.metadata()?;
    let stamp=m.modified()?;
    if let Some((n,t,h))=cache.get(path){if *n==m.len()&&*t==stamp{return Ok(h.clone())}}
    let mut hasher=Sha256::new();
    let mut buf=vec![0;1024*1024];
    loop{let n=f.read(&mut buf)?;if n==0{break}hasher.update(&buf[..n]);}
    ensure!(f.metadata()?.modified()?==stamp,"해시 계산 중 파일 변경");
    let h=format!("{:x}",hasher.finalize());
    cache.insert(path.to_owned(),(m.len(),stamp,h.clone()));Ok(h)
}
fn scan(root:&Path,dir:&Path,out:&mut Vec<Value>,cache:&mut Cache)->Result<()>{
    for entry in fs::read_dir(dir)?{
        let p=entry?.path();
        let name=p.strip_prefix(root)?.to_string_lossy().replace('\\',"/");
        if !safe(&name)||plain(&p).is_err(){continue}
        if p.is_dir(){scan(root,&p,out,cache)?}
        else if p.is_file(){
            ensure!(out.len()<20000,"동기화 폴더는 최대 20,000개입니다.");
            let size=p.metadata()?.len();
            if size<=1<<36 {out.push(json!({"name":name,"size":size,"hash":digest(&p,cache)?}))}
        }
    }
    Ok(())
}
struct Channel{
    generation:u64,state:Arc<Mutex<State>>,paths:Vec<PathBuf>,folder:Option<PathBuf>,
    root:Option<PathBuf>,partial:PathBuf,cache:Cache,batch:Vec<Item>,sync_key:String,batch_key:String
}
pub(super) fn start(generation:u64,state:Arc<Mutex<State>>,paths:Vec<PathBuf>,folder:Option<PathBuf>,downloads:PathBuf,root:Option<PathBuf>)->mpsc::Sender<Message>{
    let (tx,mut rx)=mpsc::channel::<Message>(2);
    tokio::task::spawn_blocking(move||{
        let mut channel=Channel{generation,state,paths,folder,root,partial:downloads.join(".Archive-transfer"),
            cache:HashMap::new(),batch:vec![],sync_key:String::new(),batch_key:String::new()};
        while let Some((body,reply))=rx.blocking_recv(){
            if reply.is_closed(){continue}
            let result=channel.handle(&body).map_err(|e|e.to_string());
            let _=reply.send(result);
        }
    });
    tx
}
fn answer(v:Value)->Result<Vec<u8>>{Ok(serde_json::to_vec(&v)?)}
impl Channel{
    fn live(&self)->Result<()>{ensure!(GENERATION.load(Ordering::SeqCst)==self.generation,"연결이 종료되었습니다.");Ok(())}
    fn approve(&self,text:String)->Result<()>{
        let id=Uuid::new_v4().to_string();
        let (tx,mut rx)=oneshot::channel();
        {
            let mut s=self.state.lock().unwrap();
            ensure!(s.pending.is_none(),"다른 승인 대기 중");
            s.pending=Some((id.clone(),text,tx));
        }
        let mut allowed=false;
        for _ in 0..550{
            if self.live().is_err(){break}
            if let Ok(v)=rx.try_recv(){allowed=v;break}
            std::thread::sleep(Duration::from_millis(100));
        }
        let mut s=self.state.lock().unwrap();
        if s.pending.as_ref().is_some_and(|p|p.0==id){s.pending=None}
        ensure!(allowed,"PC에서 거절했거나 승인 시간이 끝났습니다.");Ok(())
    }
    fn handle(&mut self,body:&[u8])->Result<Vec<u8>>{
        self.live()?;
        let split=body.iter().position(|b|*b==10).context("헤더 오류")?;
        ensure!(split<65536,"헤더 크기 오류");
        let v:Value=serde_json::from_slice(&body[..split])?;
        let data=&body[split+1..];
        let field=|key:&str|v[key].as_str().unwrap_or("");
        let op=field("op");
        let idx=v["index"].as_u64().unwrap_or(u64::MAX) as usize;
        let sync=v["sync"]==true;
        if op=="profile"{
            let state=self.state.lock().unwrap();
            ensure!(!state.profile.is_null(),"PC의 파일 교환에서 iPhone 화면 설정을 먼저 공유하세요.");
            return answer(state.profile.clone())
        }
        if op=="sync"{
            let root=self.root.as_ref().context("PC에서 자동 양방향 동기화를 허용한 후 다시 연결하세요.")?;
            self.approve("자동 양방향 폴더 동기화 · Archive Sync 전체를 이 연결 동안 공유하고 변경합니다.".into())?;
            directory(root)?;
            let identity=root.join(".archive-id");
            if !identity.try_exists()?{OpenOptions::new().write(true).create_new(true).open(&identity)?.write_all(Uuid::new_v4().to_string().as_bytes())?;}
            plain(&identity)?;
            let id=Uuid::parse_str(&fs::read_to_string(identity)?)?;
            self.sync_key=Uuid::new_v4().to_string();
            return answer(json!({"key":self.sync_key,"id":id.to_string()}))
        }
        if op=="batch"{
            ensure!(self.folder.is_some(),"PC 파일 받기가 꺼져 있습니다.");
            let files:Vec<Item>=serde_json::from_slice(data)?;
            ensure!((1..=500).contains(&files.len())&&files.iter().all(|i|safe(&i.name)&&!i.name.contains('/')&&i.size<=1<<36&&ok_digest(&i.hash)),"파일 목록 확인 필요");
            let total=files.iter().map(|i|i.size).sum::<u64>();
            ensure!(total<=1<<37,"전송 한도 128 GiB");
            self.approve(format!("{}개 · {:.1} MiB · {}",files.len(),total as f64/1048576.0,files.iter().take(4).map(|f|f.name.as_str()).collect::<Vec<_>>().join(", ")))?;
            self.batch=files;self.batch_key=Uuid::new_v4().to_string();
            return answer(json!({"key":self.batch_key}))
        }
        if sync{
            ensure!(!self.sync_key.is_empty()&&field("key")==self.sync_key,"동기화 승인 필요");
            self.state.lock().unwrap().last_sync=Some(std::time::Instant::now());
        }
        if op=="list"&&sync{
            let root=self.root.as_ref().unwrap();directory(root)?;
            let mut items=vec![];scan(root,root,&mut items,&mut self.cache)?;
            return answer(Value::Array(items))
        }
        let pos=v["offset"].as_u64().unwrap_or(0);
        if op=="info"||op=="read"{
            let path=if sync{resolve(self.root.as_ref().unwrap(),field("name"))?}
                else{self.paths.get(idx).context("공유 파일 없음")?.clone()};
            let hash=digest(&path,&mut self.cache)?;
            let size=path.metadata()?.len();
            if op=="info"{return answer(json!({"hash":hash,"size":size,"name":path.file_name().unwrap().to_string_lossy()}))}
            ensure!(hash==field("hash")&&pos<size,"원본이 변경되었습니다.");
            let mut file=File::open(path)?;file.seek(SeekFrom::Start(pos))?;
            let mut buf=vec![0;(size-pos).min(UNIT) as usize];file.read_exact(&mut buf)?;
            return Ok(buf)
        }
        let item=if sync{serde_json::from_value::<Item>(v.clone())?}else{
            ensure!(!self.batch_key.is_empty()&&field("key")==self.batch_key,"수신 승인 필요");
            self.batch.get(idx).context("승인하지 않은 파일")?.clone()
        };
        ensure!(ok_digest(&item.hash)&&item.size<=1<<36,"파일 정보 오류");
        let root=if sync{self.root.as_ref().unwrap()}else{self.folder.as_ref().context("받기 비활성")?};
        let dest=resolve(root,&item.name)?;
        if op=="offset"&&dest.try_exists()?&&digest(&dest,&mut self.cache)?==item.hash{
            return answer(json!({"offset":item.size,"complete":true}))
        }
        directory(&self.partial)?;
        let part=self.partial.join(format!("{}.part",item.hash));
        if part.try_exists()?{plain(&part)?}
        let mut file=OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&part)?;
        let n=file.metadata()?.len();
        if op=="offset"{
            let valid=if n>item.size{0}else if n==item.size{n}else{n/UNIT*UNIT};
            file.set_len(valid)?;
            return answer(json!({"offset":valid}))
        }
        ensure!(n==pos&&pos<=item.size,"이어서 전송할 위치가 바뀌었습니다.");
        if op=="write"{
            ensure!(pos<item.size&&data.len() as u64==(item.size-pos).min(UNIT),"블록 크기 오류");
            file.seek(SeekFrom::Start(n))?;file.write_all(data)?;
            self.state.lock().unwrap().status=format!("{} · {}%",item.name,(pos+data.len() as u64)*100/item.size);
            return answer(json!({}))
        }
        ensure!(op=="finish"&&pos==item.size,"미완료 파일");
        file.sync_all()?;drop(file);
        if digest(&part,&mut HashMap::new())?!=item.hash{
            fs::remove_file(&part)?;anyhow::bail!("내용 검증 실패 · 다시 시도하세요.")
        }
        self.live()?;
        let mut target=dest.clone();
        let mut old=None;
        if dest.try_exists()?{
            let current=digest(&dest,&mut HashMap::new())?;
            if current==item.hash{fs::remove_file(&part)?;return answer(json!({}))}
            if sync{
                ensure!(current==field("previous"),"PC 파일 변경 감지 · 다음 주기에 재확인합니다.");
                let backups=root.join(".archive-versions");directory(&backups)?;
                let saved=backups.join(format!("{}-{}",Uuid::new_v4(),dest.file_name().unwrap().to_string_lossy()));
                fs::rename(&dest,&saved)?;old=Some(saved);
            }else{target=root.join(format!("{}-{}",Uuid::new_v4(),item.name))}
        }
        // Never overwrite a racing writer. NTFS can publish a verified
        // part in one operation; exFAT uses an exclusive new file.
        let publish=(||->Result<()>{
            if fs::hard_link(&part,&target).is_err(){
                let mut source=File::open(&part)?;
                let mut dest=OpenOptions::new().write(true).create_new(true).open(&target)?;
                let result=std::io::copy(&mut source,&mut dest).and_then(|_|dest.sync_all());
                drop(dest);
                if let Err(e)=result{let _=fs::remove_file(&target);return Err(e.into())}
            }
            Ok(())
        })();
        if let Err(e)=publish{
            if let Some(saved)=old{if !dest.exists(){let _=fs::rename(saved,&dest);}}
            return Err(e)
        }
        fs::remove_file(&part)?;
        self.cache.remove(&target);
        let mut st=self.state.lock().unwrap();st.count+=1;st.status=format!("저장 완료 · {}",item.name);
        answer(json!({}))
    }
}
