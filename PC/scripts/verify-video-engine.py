#!/usr/bin/env python3
"""Decode a generated codec matrix through the exact supplied libmpv binary.
Requires Python + FFmpeg with the corresponding encoders. Never claims skipped cases passed.
Usage: python scripts/verify-video-engine.py --engine C:/mpv/mpv-2.dll --ffmpeg C:/ffmpeg/ffmpeg.exe
"""
import argparse,ctypes as C,json,os,subprocess,tempfile,time
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--engine',required=True);p.add_argument('--ffmpeg',default='ffmpeg');a=p.parse_args()
engine=Path(a.engine).resolve(strict=True)
if os.name=='nt':dll_dir=os.add_dll_directory(str(engine.parent))
lib=C.CDLL(str(engine));lib.mpv_create.restype=C.c_void_p;lib.mpv_initialize.argtypes=[C.c_void_p];lib.mpv_set_option_string.argtypes=[C.c_void_p,C.c_char_p,C.c_char_p];lib.mpv_command.argtypes=[C.c_void_p,C.POINTER(C.c_char_p)];lib.mpv_terminate_destroy.argtypes=[C.c_void_p]
class Event(C.Structure):_fields_=[('event_id',C.c_int),('error',C.c_int),('reply_userdata',C.c_uint64),('data',C.c_void_p)]
class End(C.Structure):_fields_=[('reason',C.c_int),('error',C.c_int),('playlist_entry_id',C.c_int64),('playlist_insert_id',C.c_int64),('playlist_insert_num_entries',C.c_int)]
lib.mpv_wait_event.argtypes=[C.c_void_p,C.c_double];lib.mpv_wait_event.restype=C.POINTER(Event)
cases=[('H264','libx264','mp4',[]),('HEVC','libx265','mkv',['-x265-params','pools=1:frame-threads=1']),('AV1','libaom-av1','mkv',['-cpu-used','8']),('VP9','libvpx-vp9','webm',[]),('MPEG2','mpeg2video','mpg',[]),('MPEG4','mpeg4','avi',[]),('FFV1','ffv1','mkv',[]),('ProRes','prores_ks','mov',['-pix_fmt','yuv422p10le'])]
results=[]
with tempfile.TemporaryDirectory(prefix='archive-codecs-')as folder:
 for name,codec,ext,extra in cases:
  file=Path(folder)/f'{name}.{ext}'
  try:
   made=subprocess.run([a.ffmpeg,'-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=8','-t','0.5','-an','-c:v',codec,'-threads','1',*extra,'-y',str(file)],capture_output=True,timeout=90)
  except (OSError,subprocess.TimeoutExpired)as e:results.append({'codec':name,'status':'fixture-failed','error':str(e)});continue
  if made.returncode:results.append({'codec':name,'status':'fixture-failed','error':made.stderr.decode(errors='replace')[-1000:]});continue
  ctx=lib.mpv_create()
  if not ctx:raise RuntimeError('mpv_create failed')
  try:
   for key,value in [('config','no'),('load-scripts','no'),('vo','null'),('ao','null'),('hwdec','no'),('untimed','yes'),('idle','yes'),('keep-open','no')]:
    if lib.mpv_set_option_string(ctx,key.encode(),value.encode())<0:raise RuntimeError('unsupported option '+key)
   if lib.mpv_initialize(ctx)<0:raise RuntimeError('mpv initialize failed')
   args=(C.c_char_p*4)(b'loadfile',str(file).encode('utf-8'),b'replace',None)
   if lib.mpv_command(ctx,args)<0:raise RuntimeError('loadfile failed')
   deadline=time.monotonic()+30;status='timeout';error=None
   while time.monotonic()<deadline:
    event=lib.mpv_wait_event(ctx,.1).contents
    if event.event_id==7 and event.data:
     end=C.cast(event.data,C.POINTER(End)).contents;status='passed'if end.reason==0 and end.error>=0 else'failed';error=end.error;break
   results.append({'codec':name,'status':status,'error':error})
  finally:lib.mpv_terminate_destroy(ctx)
print(json.dumps({'engine':str(engine),'mode':'actual libmpv software decode, null video/audio output','results':results,'allPassed':all(r['status']=='passed'for r in results)},ensure_ascii=False,indent=2))
raise SystemExit(0 if all(r['status']=='passed'for r in results)else 1)
