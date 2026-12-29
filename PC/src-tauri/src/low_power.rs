//! The output stream and decoder never leave their owning thread.
use rodio::{Decoder,OutputStream,OutputStreamHandle,Sink};
use serde::{Deserialize,Serialize};
use std::{fs::File,io::BufReader,sync::{Mutex,mpsc::{self,Sender,RecvTimeoutError},atomic::{AtomicBool,Ordering}},time::{Duration,SystemTime,UNIX_EPOCH}};
use tauri::{AppHandle,Emitter,Manager,State};

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Queue {
    session:String, ids:Vec<String>, index:usize, position:f64, volume:f32,
    repeat:String, deadline:Option<u64>, after_track:bool,
}
#[derive(Clone,Serialize,Default)]
pub struct Snapshot {
    pub index:usize, pub position:f64, pub playing:bool, pub volume:f32, pub error:String
}
enum Action { Start(Queue,Sender<Result<(),String>>), Take(Sender<Option<Snapshot>>), Key(String) }
pub struct Engine {
    tx:Sender<Action>,
    auto:AtomicBool,
    pub sleeping:AtomicBool,
    game:AtomicBool,
    park:AtomicBool,
    games:Mutex<(Vec<String>,Vec<String>)>,
}
fn open(app:&AppHandle,handle:&OutputStreamHandle,q:&Queue,index:usize,pos:f64)->Result<Sink,String>{
    let core=app.state::<crate::core::CoreState>();
    let library=app.state::<crate::music::MusicState>();
    let path=crate::music::resolve_track_path(app,&core,&library,&q.session,&q.ids[index])?;
    let file=File::open(path).map_err(|e|e.to_string())?;
    let decoder=Decoder::new(BufReader::with_capacity(65536,file)).map_err(|e|e.to_string())?;
    let sink=Sink::try_new(handle).map_err(|e|e.to_string())?;
    sink.pause();
    sink.set_volume(q.volume);
    sink.append(decoder);
    if pos>0.1 {sink.try_seek(Duration::from_secs_f64(pos)).map_err(|e|e.to_string())?;}
    Ok(sink)
}
struct Player {sink:Sink,handle:OutputStreamHandle,_stream:OutputStream,q:Queue,error:String}
impl Player {
    fn start(app:&AppHandle,q:Queue)->Result<Self,String>{
        let (stream,handle)=OutputStream::try_default().map_err(|e|e.to_string())?;
        let sink=open(app,&handle,&q,q.index,q.position)?;
        sink.play();
        Ok(Self{sink,handle,_stream:stream,q,error:String::new()})
    }
    fn advance(&mut self,app:&AppHandle,previous:bool,ended:bool){
        let q=&self.q;
        if ended && q.after_track {self.sink.pause();return}
        let next=if ended && q.repeat=="one" {q.index}
            else if previous && self.sink.get_pos().as_secs()>3 {q.index}
            else if previous {if q.index>0 {q.index-1} else if q.repeat=="all"{q.ids.len()-1}else{0}}
            else if q.index+1<q.ids.len(){q.index+1}
            else if q.repeat=="all"{0}
            else {if ended{self.sink.pause()} return};
        match open(app,&self.handle,q,next,0.0){
            Ok(new)=>{
                let play=ended || !self.sink.is_paused();
                self.sink.stop();self.sink=new;
                self.q.index=next;self.error.clear();
                if play {self.sink.play()}
            }
            Err(e)=>{self.sink.pause();self.error=e;show(app);}
        }
    }
    fn snapshot(&self)->Snapshot{
        Snapshot{index:self.q.index,position:self.sink.get_pos().as_secs_f64(),
            playing:!self.sink.is_paused()&&!self.sink.empty(),volume:self.q.volume,error:self.error.clone()}
    }
}
fn worker(app:AppHandle,rx:mpsc::Receiver<Action>){
    let mut player:Option<Player>=None;
    loop {
        let active=player.as_ref().is_some_and(|p|!p.sink.is_paused());
        let msg=if active {rx.recv_timeout(Duration::from_millis(150))} else {rx.recv().map_err(|_|RecvTimeoutError::Disconnected)};
        match msg {
            Err(RecvTimeoutError::Disconnected)=>return,
            Err(RecvTimeoutError::Timeout)=>if let Some(p)=player.as_mut(){
                let now=SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
                if p.q.deadline.is_some_and(|v|now>=v as u128){p.sink.pause();p.q.deadline=None;}
                else if p.sink.empty(){p.advance(&app,false,true);}
            },
            Ok(Action::Start(q,reply))=>{
                if player.is_some(){let _=reply.send(Err("이미 절전 재생 중입니다.".into()));continue}
                match Player::start(&app,q){
                    Ok(p)=>{if reply.send(Ok(())).is_ok(){player=Some(p)}}
                    Err(e)=>{let _=reply.send(Err(e));}
                }
            }
            Ok(Action::Take(reply))=>{
                let value=player.take().map(|p|p.snapshot());
                let _=reply.send(value);
            }
            Ok(Action::Key(key))=>if let Some(p)=player.as_mut(){
                match key.as_str(){
                    "toggle"=>if p.sink.empty(){p.q.index=0;match open(&app,&p.handle,&p.q,0,0.0){Ok(s)=>{p.sink=s;p.sink.play()},Err(e)=>p.error=e}}
                        else if p.sink.is_paused(){p.sink.play()}else{p.sink.pause()},
                    "prev"|"next"=>p.advance(&app,key=="prev",false),
                    "up"|"down"=>{p.q.volume=(p.q.volume+if key=="up"{0.05}else{-0.05}).clamp(0.,1.);p.sink.set_volume(p.q.volume);}
                    _=>{}
                }
            }
        }
    }
}
fn main_only(w:&tauri::Window)->Result<(),String>{
    if w.label()=="main"{Ok(())}else{Err("메인 창에서만 사용할 수 있습니다.".into())}
}
#[tauri::command]
pub async fn power_enter(window:tauri::Window,state:State<'_,Engine>,queue:Option<Queue>)->Result<(),String>{
    main_only(&window)?;
    if state.sleeping.swap(true,Ordering::SeqCst){return Err("이미 절전 모드입니다.".into())}
    let result=(||{
        if let Some(q)=queue{
            if q.index>=q.ids.len() || q.ids.len()>100000 || !q.volume.is_finite() ||
                !(0.0..=1.0).contains(&q.volume) || !(0.0..=604800.0).contains(&q.position) {
                return Err("재생 대기열을 확인하세요.".to_string())
            }
            let (tx,rx)=mpsc::channel();
            state.tx.send(Action::Start(q,tx)).map_err(|e|e.to_string())?;
            rx.recv().map_err(|e|e.to_string())??;
        }
        window.hide().map_err(|e|e.to_string())
    })();
    if result.is_err(){
        state.sleeping.store(false,Ordering::SeqCst);
        let (tx,_)=mpsc::channel();let _=state.tx.send(Action::Take(tx));
    }
    result
}
#[tauri::command]
pub async fn power_leave(window:tauri::Window,state:State<'_,Engine>)->Result<Option<Snapshot>,String>{
    main_only(&window)?;
    state.sleeping.store(false,Ordering::SeqCst);
    state.game.store(false,Ordering::SeqCst);
    suspend_view(window.app_handle(),false);
    let _=window.show();
    let _=window.unminimize();
    let (tx,rx)=mpsc::channel();
    state.tx.send(Action::Take(tx)).map_err(|e|e.to_string())?;
    rx.recv().map_err(|e|e.to_string())
}
#[tauri::command]
pub async fn power_config(window:tauri::Window,state:State<'_,Engine>,auto:bool,games:Vec<String>,except:Vec<String>,hotkeys:bool,media_keys:bool)->Result<(),String>{
    main_only(&window)?;
    *state.games.lock().map_err(|e|e.to_string())?=(games,except);
    state.auto.store(auto,Ordering::Relaxed);
    use tauri_plugin_global_shortcut::{GlobalShortcutExt,ShortcutState};
    let shortcuts=window.app_handle().global_shortcut();
    shortcuts.unregister_all().map_err(|e|e.to_string())?;
    let mut bindings=Vec::new();
    if hotkeys{
        bindings.extend([("Ctrl+Alt+Space","toggle"),("Ctrl+Alt+ArrowLeft","prev"),("Ctrl+Alt+ArrowRight","next"),("Ctrl+Alt+ArrowUp","up"),("Ctrl+Alt+ArrowDown","down"),("Ctrl+Alt+KeyA","show")]);
    }
    if media_keys{
        bindings.extend([("MediaPlayPause","toggle"),("MediaTrackPrevious","prev"),("MediaTrackNext","next")]);
    }
    let mut failed=Vec::new();
    for (accelerator,key) in bindings {
        if shortcuts.on_shortcut(accelerator,move|app,_,event|{
            if event.state()!=ShortcutState::Pressed{return}
            if key=="show"{show(app)}
            else if asleep(app){let _=app.state::<Engine>().tx.send(Action::Key(key.to_owned()));}
            else{let _=app.emit_to("main","power-key",key);}
        }).is_err(){failed.push(accelerator);}
    }
    if !failed.is_empty(){return Err(format!("등록할 수 없는 단축키: {}",failed.join(", ")))}
    Ok(())
}
fn suspend_view(app:&AppHandle,park:bool){
    let Some(state)=app.try_state::<Engine>() else{return};
    state.park.store(park,Ordering::SeqCst);
    #[cfg(windows)]
    if let Some(w)=app.get_webview_window("main"){
        let owner=app.clone();
        let _=w.with_webview(move|view|{
            use windows::core::Interface;
            use webview2_com::{Microsoft::Web::WebView2::Win32::ICoreWebView2_3,TrySuspendCompletedHandler};
            let state=owner.state::<Engine>();
            if state.park.load(Ordering::SeqCst)!=park{return}
            unsafe {
                let Ok(base)=view.controller().CoreWebView2() else{return};
                let Ok(browser)=base.cast::<ICoreWebView2_3>() else{return};
                if park {
                    let retry=browser.clone();
                    let app=owner.clone();
                    let done=TrySuspendCompletedHandler::create(Box::new(move |_,_|{
                        if !app.state::<Engine>().park.load(Ordering::SeqCst){let _=retry.Resume();}
                        Ok(())
                    }));
                    let _=browser.TrySuspend(&done);
                }else{let _=browser.Resume();}
            }
        });
    }
}
#[tauri::command]
pub fn power_park(window:tauri::Window,app:AppHandle,game:bool)->Result<(),String>{
    main_only(&window)?;
    if asleep(&app)&&!window.is_visible().unwrap_or(true){
        app.state::<Engine>().game.store(game,Ordering::SeqCst);
        suspend_view(&app,true);
    }
    Ok(())
}
pub fn show(app:&AppHandle){
    suspend_view(app,false);
    if let Some(w)=app.get_webview_window("main"){
        let _=w.show();let _=w.unminimize();let _=w.set_focus();
        let _=app.emit_to("main","power-return","show");
    }
}

#[cfg(windows)]
fn foreground(games:&[String],except:&[String])->bool {
    use std::ffi::c_void;
    type Handle=*mut c_void;
    #[repr(C)] #[derive(Default,PartialEq)] struct Rect {left:i32,top:i32,right:i32,bottom:i32}
    #[repr(C)] #[derive(Default)] struct Info {size:u32,monitor:Rect,work:Rect,flags:u32}
    #[link(name="user32")]
    extern "system" {
        fn GetForegroundWindow()->Handle;
        fn GetShellWindow()->Handle;
        fn GetWindowThreadProcessId(w:Handle,p:*mut u32)->u32;
        fn GetWindowRect(w:Handle,r:*mut Rect)->i32;
        fn MonitorFromWindow(w:Handle,f:u32)->Handle;
        fn GetMonitorInfoW(m:Handle,i:*mut Info)->i32;
    }
    #[link(name="kernel32")]
    extern "system" {
        fn OpenProcess(access:u32,inherit:i32,pid:u32)->Handle;
        fn QueryFullProcessImageNameW(p:Handle,f:u32,s:*mut u16,len:*mut u32)->i32;
        fn CloseHandle(h:Handle)->i32;
    }
    unsafe {
        let w=GetForegroundWindow();
        if w.is_null() || w==GetShellWindow(){return false}
        let mut pid=0;
        GetWindowThreadProcessId(w,&mut pid);
        if pid==0 || pid==std::process::id(){return false}
        let proc=OpenProcess(0x1000,0,pid);
        if proc.is_null(){return false}
        let mut buffer=[0u16;1024];let mut len=buffer.len() as u32;
        let ok=QueryFullProcessImageNameW(proc,0,buffer.as_mut_ptr(),&mut len);
        CloseHandle(proc);
        if ok==0{return false}
        let path=String::from_utf16_lossy(&buffer[..len as usize]);
        let name=std::path::Path::new(&path).file_name().unwrap_or_default().to_string_lossy();
        if name.eq_ignore_ascii_case("explorer.exe") || except.iter().any(|v|v.eq_ignore_ascii_case(&name)){return false}
        if !games.is_empty(){return games.iter().any(|v|v.eq_ignore_ascii_case(&name))}
        let mut rect=Rect::default();
        let mut info=Info{size:std::mem::size_of::<Info>() as u32,..Default::default()};
        GetWindowRect(w,&mut rect)!=0 && GetMonitorInfoW(MonitorFromWindow(w,2),&mut info)!=0 && rect==info.monitor
    }
}
pub fn asleep(app:&AppHandle)->bool{
    app.try_state::<Engine>().is_some_and(|s|s.sleeping.load(Ordering::Relaxed))
}
pub fn setup(app:&tauri::App)->tauri::Result<()> {
    use tauri::{menu::{Menu,MenuItem},tray::TrayIconBuilder};
    let (tx,rx)=mpsc::channel();
    app.manage(Engine{tx,auto:AtomicBool::new(false),sleeping:AtomicBool::new(false),game:AtomicBool::new(false),park:AtomicBool::new(false),games:Mutex::new(Default::default())});
    let menu=Menu::new(app)?;
    for (id,name) in [("show","Archive 열기"),("sleep","초절전 모드"),("prev","이전 곡"),("toggle","재생 / 일시정지"),("next","다음 곡"),("up","음량 +"),("down","음량 −"),("quit","완전히 종료")]{
        menu.append(&MenuItem::with_id(app,id,name,true,None::<&str>)?)?;
    }
    let mut tray=TrayIconBuilder::new().tooltip("Archive · 음악 및 절전").menu(&menu);
    if let Some(icon)=app.default_window_icon(){tray=tray.icon(icon.clone());}
    tray.on_menu_event(|app,event|{
        let engine=app.state::<Engine>();
        let key: &str=event.id.as_ref();
        match key {
            "show"=>show(app),
            "quit"=>{suspend_view(app,false);let _=app.emit_to("main","power-key","quit");}
            "sleep"=>{let _=app.emit_to("main","power-key","sleep");}
            _ if asleep(app)=>{let _=engine.tx.send(Action::Key(key.to_owned()));}
            _=>{let _=app.emit_to("main","power-key",key);}
        }
    }).build(app)?;
    let owner=app.handle().clone();
    std::thread::spawn(move||worker(owner,rx));
    #[cfg(windows)] {
        let owner=app.handle().clone();
        std::thread::spawn(move||{
            let mut active=false;
            loop {
                std::thread::sleep(Duration::from_secs(3));
                let state=owner.state::<Engine>();
                let detected=state.auto.load(Ordering::Relaxed) && state.games.lock().map(|v|foreground(&v.0,&v.1)).unwrap_or(false);
                if detected!=active {
                    active=detected;
                    if !active && state.game.load(Ordering::SeqCst){show(&owner);}
                    let _=owner.emit_to("main","power-key",if active{"game"}else{"game-end"});
                }
            }
        });
    }
    Ok(())
}

#[tauri::command]
pub fn process_sample(window:tauri::Window)->Result<(u64,usize,usize),String>{
    main_only(&window)?;
    #[cfg(windows)] {
        use std::ffi::c_void;
        #[repr(C)] #[derive(Default)]
        struct Counters {length:u32,faults:u32,peak:usize,working:usize,other:[usize;6]}
        #[link(name="kernel32")]
        extern "system"{
            fn GetCurrentProcess()->*mut c_void;
            fn GetProcessTimes(handle:*mut c_void,creation:*mut u64,exit:*mut u64,kernel:*mut u64,user:*mut u64)->i32;
            fn K32GetProcessMemoryInfo(handle:*mut c_void,data:*mut Counters,len:u32)->i32;
        }
        let mut c=Counters::default();
        let len=std::mem::size_of::<Counters>() as u32;
        c.length=len;
        let(mut creation,mut exit,mut kernel,mut user)=(0,0,0,0);
        unsafe {
            let h=GetCurrentProcess();
            if GetProcessTimes(h,&mut creation,&mut exit,&mut kernel,&mut user)==0||
                K32GetProcessMemoryInfo(h,&mut c,len)==0{return Err("측정 실패".into())}
        }
        Ok((kernel+user,c.working,std::thread::available_parallelism().map(|n|n.get()).unwrap_or(1)))
    }
    #[cfg(not(windows))] {Err("Windows 전용".into())}
}

#[tauri::command]
pub fn startup_tray(window:tauri::Window)->bool{
    window.label()=="main" && std::env::args_os().any(|a|a=="--archive-tray")
}
