import concurrent.futures,http.client,json,os,queue,secrets,socket,subprocess,tempfile,threading,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
BINARY=Path(os.environ.get('KENNEDY_TEST_BINARY',str(ROOT/'backend/target/debug'/('kennedy-hx900.exe' if os.name=='nt' else 'kennedy-hx900'))))
def main():
 with tempfile.TemporaryDirectory(prefix='kennedy-resources-') as folder:
  base=Path(folder);cfg=base/'com.sheolware.kennedy-hx900';cfg.mkdir()
  stage=base/'.kennedy-stage-123-456-1';stage.mkdir();(stage/'owner').write_text('Kennedy media staging v1\n');(stage/'media.wav').write_bytes(b'incomplete copy')
  (cfg/'pending-edit.json').write_text(json.dumps(str(stage)));(cfg/'state.json.123.1.tmp').write_text('partial')
  keep=base/'keep.wav';keep.write_bytes(b'original');(cfg/'radio-cache.json').write_text('{damaged-cache')
  token=secrets.token_hex(32);env=dict(os.environ,KENNEDY_SESSION_TOKEN=token,XDG_CONFIG_HOME=str(base),APPDATA=str(base))
  proc=subprocess.Popen([str(BINARY),'--web',str(ROOT/'src')],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  lines=queue.Queue();threading.Thread(target=lambda:lines.put(proc.stdout.readline()),daemon=True).start()
  try:
   line=lines.get(timeout=15);assert line.startswith('KENNEDY_PORT='),(line,proc.poll());port=int(line.split('=')[1]);address=('127.0.0.1',port)
   def request(path='/',body=None,auth=True):
    conn=http.client.HTTPConnection(*address,timeout=12)
    try:
     hs={'X-Kennedy-Token':token} if auth else {}
     if body is not None:hs['Content-Type']='application/json'
     conn.request('POST' if body is not None else 'GET',path,json.dumps(body) if body is not None else None,hs)
     res=conn.getresponse();return res.status,res.read()
    finally:conn.close()
   assert not stage.exists() and not (cfg/'state.json.123.1.tmp').exists();assert keep.read_bytes()==b'original'
   second=subprocess.run([str(BINARY),'--web',str(ROOT/'src')],env=env,capture_output=True,text=True,timeout=10)
   assert second.returncode!=0 and 'another backend' in second.stderr
   assert request('/cmd/save_radio_cache',{'cache':{}})==(200,b'true')
   state={'state':{'v':2,'tracks':[],'emptyLibrary':True}};assert request('/cmd/save_state',state)==(200,b'true');stamp=(cfg/'state.json').stat().st_mtime_ns
   for _ in range(100):assert request('/cmd/save_state',state)==(200,b'true')
   assert (cfg/'state.json').stat().st_mtime_ns==stamp and not list(cfg.glob('*.tmp'))
   payloads=[b'GET / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 999999999999\r\n\r\n',b'GET /'+b'x'*70000+b' HTTP/1.1\r\n\r\n',b'POST / HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n']
   for payload in payloads:
    with socket.create_connection(address,timeout=3) as client:
     try:client.sendall(payload);reply=client.recv(256)
     except (ConnectionResetError,BrokenPipeError):reply=b''
     assert not reply or b'400' in reply or b'431' in reply,reply
   def stats():
    p=Path('/proc')/str(proc.pid)
    if not (p/'status').exists():return None
    d={x.split(':')[0]:x.split(':')[1].strip() for x in (p/'status').read_text().splitlines() if ':' in x}
    if int(d['Threads'])<2 or int(d['VmRSS'].split()[0])<1024:return None
    return {'rss_kib':int(d['VmRSS'].split()[0]),'threads':int(d['Threads']),'fds':len(list((p/'fd').iterdir()))}
   baseline=stats();slow=[]
   for _ in range(150):
    try:c=socket.create_connection(address,timeout=2);c.sendall(b'GET / HTTP/1.1\r\nX-Hold: ');slow.append(c)
    except OSError:pass
   time.sleep(.15)
   alive=0
   for c in slow:
    c.settimeout(.002)
    try:
     if c.recv(1,socket.MSG_PEEK):alive+=1
    except socket.timeout:alive+=1
    except OSError:pass
   assert alive<=40,alive
   peak=stats()
   if peak:assert peak['threads']<=80 and peak['fds']<=120 and peak['rss_kib']-baseline['rss_kib']<65536,(baseline,peak)
   for c in slow:c.close()
   deadline=time.monotonic()+12
   while True:
    try:
     if request()[0]==200:break
    except OSError:pass
    assert time.monotonic()<deadline,'service did not recover';time.sleep(.05)
   def cycle(_):assert request(auth=False)[0]==403 and request()[0]==200
   samples=[]
   for _ in range(3):
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:list(pool.map(cycle,range(150)))
    samples.append(stats())
   if samples[-1]:assert samples[-1]['rss_kib']-samples[0]['rss_kib']<16384 and samples[-1]['fds']<=samples[0]['fds']+16,samples
   (cfg/'state.json').write_text('{broken');assert request('/cmd/load_state',{})==(200,b'null')
   kept=list(cfg.glob('state.json.broken-*'));assert len(kept)==1 and kept[0].read_text()=='{broken'
   code,body=request('/cmd/state_recovery',{});assert code==200 and json.loads(body)==str(kept[0])
   assert request('/cmd/state_recovery',{})==(200,b'null')
   assert request('/cmd/save_state',state)==(200,b'true') and json.loads((cfg/'state.json').read_text())==state['state']
   print(json.dumps({'passed':True,'slow_connections':150,'retained_partial_connections':alive,'process_metrics_note':'Unavailable when the runtime supplies virtualized /proc counters','repeated_http_requests':900,'identical_saves':100,'baseline':baseline,'peak':peak,'steady_samples':samples,'recovery':'staged copy removed; original retained; concurrent backend rejected; damaged settings moved aside'},indent=2))
  finally:
   proc.terminate()
   try:proc.wait(timeout=5)
   except subprocess.TimeoutExpired:proc.kill();proc.wait()
if __name__=='__main__':main()
