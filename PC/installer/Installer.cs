using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

internal static class Installer {
    const string Title="Archive";
    const string OldLauncher="6392c82547af21ce55b12890867a6ed6f93a71abff5363e638f60cf6a145716c";
    static readonly string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Archive");
    static readonly string Active=Path.Combine(Root,"Archive.exe");
    static readonly string Backup=Path.Combine(Root,"backup");
    static readonly string Manager=Path.Combine(Backup,"ArchiveManager.exe");
    static readonly string Previous=Path.Combine(Backup,"previous.exe");
    static readonly string Legacy=Path.Combine(Root,"app","Archive.exe");
    static string Digest(string file){
        using(var sha=SHA256.Create())using(var stream=File.OpenRead(file))
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }
    static bool Ask(string text){
        return MessageBox.Show(text,Title,MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
    }
    static void Notify(string text){MessageBox.Show(text,Title,MessageBoxButtons.OK,MessageBoxIcon.Information);}
    static void Guard(string path){
        if((Directory.Exists(path)||File.Exists(path))&&(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
            throw new IOException("연결된 경로에는 설치할 수 없습니다. "+path);
    }
    static void Check(string file,string expected){
        if(!String.Equals(Digest(file),expected.Trim(),StringComparison.OrdinalIgnoreCase))
            throw new IOException("파일의 SHA-256 값이 다릅니다. 같은 빌드에서 받은 파일을 사용하세요.");
    }
    static void SelectUpdate(){
        using(var pick=new OpenFileDialog()){
            pick.Title="GitHub 빌드에서 받은 ArchiveSetup.exe 선택";
            pick.Filter="Archive 설치 파일|ArchiveSetup.exe";
            pick.CheckFileExists=true;pick.RestoreDirectory=true;
            if(pick.ShowDialog()!=DialogResult.OK)return;
            string exe=pick.FileName;
            string checksum=Path.Combine(Path.GetDirectoryName(exe),"ArchiveSetup.sha256");
            if(!File.Exists(checksum))throw new IOException("설치 파일 옆에 ArchiveSetup.sha256이 필요합니다. GitHub 결과물 ZIP을 모두 풀어 주세요.");
            using(var hold=File.Open(exe,FileMode.Open,FileAccess.Read,FileShare.Read)){
                Check(exe,File.ReadAllText(checksum));
                if(!Ask("직접 관리하는 GitHub Actions에서 받은 설치 파일인가요?\n\n"+exe+"\n\n체크섬 일치는 배포자의 신원을 증명하지 않습니다. 신뢰하는 파일만 실행하세요."))return;
                Process.Start(new ProcessStartInfo(exe){UseShellExecute=true,WorkingDirectory=Root});
            }
        }
    }
    static bool Running(){
        foreach(var p in Process.GetProcessesByName("Archive")){
            using(p){
                try{
                    var file=p.MainModule.FileName;
                    if(String.Equals(file,Active,StringComparison.OrdinalIgnoreCase)||String.Equals(file,Legacy,StringComparison.OrdinalIgnoreCase)){
                        if(p.MainWindowHandle!=IntPtr.Zero)p.CloseMainWindow();
                        if(!p.WaitForExit(12000))return true;
                    }
                }catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){return true;}
            }
        }
        return false;
    }
    static void Extract(string name,string target){
        using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)){
            if(s==null)throw new IOException("설치 구성 요소가 없습니다. "+name);
            using(var f=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)){s.CopyTo(f);f.Flush(true);}
        }
    }
    static void Swap(string src,string dest,string old){
        if(File.Exists(dest))File.Replace(src,dest,old);else File.Move(src,dest);
    }
    static void Shortcuts(){
        Type t=Type.GetTypeFromProgID("WScript.Shell");
        dynamic shell=Activator.CreateInstance(t);
        foreach(var folder in new[]{Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolder.Programs}){
            string directory=Environment.GetFolderPath(folder);
            if(!Directory.Exists(directory))continue;
            string path=Path.Combine(directory,"아카이브.lnk");
            dynamic link=shell.CreateShortcut(path);
            if(File.Exists(path)&&!String.Equals((string)link.TargetPath,Active,StringComparison.OrdinalIgnoreCase)&&
                !String.Equals((string)link.TargetPath,Legacy,StringComparison.OrdinalIgnoreCase))continue;
            link.TargetPath=Active;link.WorkingDirectory=Root;link.Arguments="";link.IconLocation=Active+",0";link.Save();
        }
    }
    static void Apply(bool restore){
        Guard(Root);Guard(Backup);Guard(Manager);Guard(Active);Guard(Previous);Guard(Previous+".sha256");
        bool launcher=File.Exists(Active)&&Digest(Active)==OldLauncher;
        string current=launcher?Legacy:Active;
        if(launcher){Guard(Path.GetDirectoryName(Legacy));Guard(Legacy);}
        if(!File.Exists(current)&&File.Exists(Legacy)){Guard(Path.GetDirectoryName(Legacy));Guard(Legacy);current=Legacy;}
        bool existing=File.Exists(current);
        if(existing&&!launcher&&current==Active&&!File.Exists(Manager)&&
           !Ask("기존 설치 관리자가 없는 경로에 실행 파일이 있습니다. 복구본을 만들고 이 파일을 교체할까요?\n"+current))return;
        if(restore){
            if(!File.Exists(Previous)||!File.Exists(Previous+".sha256"))throw new IOException("아직 복구할 이전 버전이 없습니다.");
            Check(Previous,File.ReadAllText(Previous+".sha256"));
        }
        string action=restore?"직전 버전 복구":existing?"업데이트":"설치";
        if(!Ask("Archive "+action+"\n"+Root+"\n\n"+(existing?"작업을 저장해 주세요. 앱에 정상 종료를 요청합니다.\n현재 실행 파일은 복구용으로 보관합니다.\n":"")+"음악과 사용자 데이터는 변경하지 않습니다. 계속할까요?"))return;
        Directory.CreateDirectory(Backup);
        foreach(string dir in new[]{"logs","packs"}){string path=Path.Combine(Root,dir);Guard(path);Directory.CreateDirectory(path);}
        string work=Path.Combine(Backup,"stage-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        string app=Path.Combine(work,"Archive.exe"), helper=Path.Combine(work,"ArchiveManager.exe");
        string old=Path.Combine(work,"old.exe"),undo=Path.Combine(work,"undo.exe");
        bool keep=false;
        try{
            if(restore){
                File.Copy(Previous,app);Check(app,File.ReadAllText(Previous+".sha256"));
            }else{
                Extract("Archive.payload",app);
                Extract("Archive.hash",Path.Combine(work,"app.sha256"));
                Check(app,File.ReadAllText(Path.Combine(work,"app.sha256")));
                Extract("Archive.manager",helper);
            }
            if(existing&&Digest(app)==Digest(current)&&!launcher&&!restore&&File.Exists(Manager)){
                Notify("같은 실행 파일이 이미 설치되어 있습니다.");return;
            }
            while(Running()){
                if(!Ask("앱이 실행 중입니다. 미저장 작업을 저장하고 트레이에서도 종료한 뒤 다시 시도할까요?"))return;
            }
            if(existing){
                File.Copy(current,undo);
                string hash=Digest(current);Check(undo,hash);
                File.WriteAllText(undo+".sha256",hash);
            }
            if(!restore)Swap(helper,Manager,Path.Combine(work,"old-manager.exe"));
            Swap(app,Active,old);
            try{
                if(existing){
                    Swap(undo,Previous,Path.Combine(work,"last-backup.exe"));
                    Swap(undo+".sha256",Previous+".sha256",Path.Combine(work,"last.sha256"));
                }
            }catch{
                keep=true;
                if(File.Exists(old))File.Replace(old,Active,Path.Combine(work,"interrupted.exe"));
                if(File.Exists(Path.Combine(work,"last-backup.exe")))File.Replace(Path.Combine(work,"last-backup.exe"),Previous,null);
                throw new IOException("백업 기록에 실패했습니다. 복구 자료를 보존했습니다.\n"+work);
            }
            try{Shortcuts();}catch(Exception e){Notify("앱은 설치됐지만 바로가기를 만들지 못했습니다.\n"+Active+"\n"+e.Message);}
            if(Ask(action+" 완료. Archive를 열까요?"))Process.Start(new ProcessStartInfo(Active){WorkingDirectory=Root,UseShellExecute=true});
        }finally{
            if(!keep){
                try{foreach(string f in Directory.GetFiles(work))File.Delete(f);Directory.Delete(work,false);}catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
    }
    [STAThread] static int Main(string[] args){
        Application.EnableVisualStyles();
        try{
#if MANAGER
            if(args.Length==1&&args[0]=="update"){SelectUpdate();return 0;}
#endif
            using(var mutex=new Mutex(false,@"Local\ArchiveInstallV1")){
                bool acquired;
                try{acquired=mutex.WaitOne(0);}catch(AbandonedMutexException){acquired=true;}
                if(!acquired){Notify("다른 설치 작업이 진행 중입니다.");return 1;}
                try{
#if MANAGER
                    Apply(true);
#else
                    Apply(false);
#endif
                }finally{mutex.ReleaseMutex();}
            }
            return 0;
        }catch(Exception e){MessageBox.Show(e.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Error);return 1;}
    }
}
