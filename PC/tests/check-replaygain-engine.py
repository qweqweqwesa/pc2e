"""Optional FFmpeg CLI/filter check, not app Rust execution. Pass an installed engine path."""
from pathlib import Path
import sys,subprocess,tempfile,wave,math,struct,re,hashlib
engine=Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory() as directory:
    results=[]
    for amplitude in [0.1,0.4,0.0]:
        path=Path(directory)/f'tone-{amplitude}.wav'
        with wave.open(str(path),'wb') as out:
            out.setparams((2,2,48000,0,'NONE','not compressed'))
            out.writeframes(b''.join(struct.pack('<hh',*([round(amplitude*32767*math.sin(2*math.pi*1000*i/48000))]*2)) for i in range(48000*2)))
        before=hashlib.sha256(path.read_bytes()).hexdigest()
        args=[str(engine),'-hide_banner','-nostdin','-nostats','-loglevel','info','-threads','1','-protocol_whitelist','file,pipe','-i',str(path),'-map','0:a:0','-vn','-sn','-dn','-filter_threads','1','-af','replaygain','-f','null','-']
        job=subprocess.run(args,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True,timeout=30)
        assert job.returncode==0,job.stderr
        gain=float(re.findall(r'\[.*replaygain.*\].*track_gain =\s*([-+\d.]+)',job.stderr)[-1])
        peak=float(re.findall(r'\[.*replaygain.*\].*track_peak =\s*([-+\d.]+)',job.stderr)[-1])
        assert hashlib.sha256(path.read_bytes()).hexdigest()==before
        results.append((gain,peak))
    assert abs((results[0][0]-results[1][0])-20*math.log10(4))<0.15,results
    assert abs(results[1][1]/results[0][1]-4)<0.02,results
    assert results[2][1]==0,results
    print('PASS: real FFmpeg full-track analysis, gain/peak amplitude relationships, silence, unchanged source bytes; not Windows/Rust execution')
