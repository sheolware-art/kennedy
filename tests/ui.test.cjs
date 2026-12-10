const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {JSDOM,VirtualConsole}=require('jsdom');
const root=path.join(__dirname,'..');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function setup(state=null,replies={}){
 const errors=[],saves=[],alerts=[];
 const vc=new VirtualConsole();
 vc.on('error',(...args)=>errors.push(args.join(' ')));
 const dom=new JSDOM(fs.readFileSync(path.join(root,'src/index.html'),'utf8'),{
  url:'http://127.0.0.1:4321/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc
 });
 const w=dom.window;
 w.TextDecoder=TextDecoder;w.TextEncoder=TextEncoder;
 w.fetch=async url=>new Response(String(url).includes('i18n/')?fs.readFileSync(path.join(root,'src/i18n/en.json'),'utf8'):'[]',{'headers':{'content-type':'application/json'}});
 w.KHX={invoke:async(cmd,args)=>{
  if(cmd==='proxy_port')return 4321;
  if(cmd==='app_lang')return 'en';
  if(cmd==='load_state'){if(state instanceof Error)throw state;return state;}
  if(cmd==='save_state'){saves.push(args.state);return true;}
  if(Object.hasOwn(replies,cmd))return replies[cmd];
  return null;
 },onBeforeClose(fn){w.saveBeforeClose=fn;}};
 w.alert=message=>alerts.push(String(message));
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
 w.ResizeObserver=class{observe(){}disconnect(){}};
 w.IntersectionObserver=class{observe(){}disconnect(){}};
 w.HTMLMediaElement.prototype.play=function(){return Promise.resolve()};
 w.HTMLMediaElement.prototype.pause=function(){};
 w.HTMLMediaElement.prototype.load=function(){};
 w.HTMLElement.prototype.scrollTo=function(){};
 w.HTMLElement.prototype.scrollBy=function(){};
 w.HTMLCanvasElement.prototype.getContext=function(){return new Proxy({canvas:this,measureText:()=>({width:10}),createLinearGradient:()=>({addColorStop(){}})}, {get:(t,k)=>k in t?t[k]:()=>{}})};
 const context=dom.getInternalVMContext(),modules=new Map();
 function get(file){
  file=path.resolve(file);
  if(!modules.has(file))modules.set(file,new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context,identifier:file}));
  return modules.get(file);
 }
 const main=get(path.join(root,'src/js/main.js'));
 await main.link((ref,parent)=>get(path.join(path.dirname(parent.identifier),ref)));
 await main.evaluate();
 for(let i=0;i<100&&!w.document.body.classList.contains('ready');i++)await sleep(10);
 const core=get(path.join(root,'src/js/core.js')).namespace;
 const list=get(path.join(root,'src/js/list.js')).namespace;
 return {dom,w,core,list,errors,saves,alerts};
}
test('application starts and renders the demo with no initialization errors',async()=>{
 const h=await setup();
 try{
  assert.ok(h.w.document.body.classList.contains('ready'));
  assert.equal(h.w.document.querySelectorAll('#plist .row').length,8);
  assert.equal(h.w.document.querySelector('[role="alert"]'),null);
  assert.deepEqual(h.errors,[]);
 }finally{h.dom.window.close()}
});
test('malformed saved state is normalized without stopping startup',async()=>{
 const h=await setup({v:2,volume:999,bright:-4,eq:[-20,5,NaN,0,0,0,0,0,0,0],accent:'__proto__',preset:'__proto__',
  tracks:[null,{}, {path:'/missing.wav',title:{bad:true},artist:[],dur:Infinity}],channels:[null,{url:'javascript:alert(1)',name:'bad'}],emptyLibrary:false});
 try{
  assert.equal(h.core.S.volume,1);assert.equal(h.core.S.bright,0);
  assert.equal(h.core.S.accent,'ICE');assert.equal(h.core.S.preset,'CUSTOM');
  assert.equal(h.core.S.tracks.length,1);assert.equal(h.core.S.tracks[0].dur,0);
  assert.equal(h.core.S.channels.length,0);
  assert.equal(h.w.document.querySelector('[role="alert"]'),null);
  assert.deepEqual(h.errors,[]);
 }finally{h.dom.window.close()}
});
test('large list yields to the event loop and clear cancels an unfinished rebuild',async()=>{
 const h=await setup();
 try{
  h.core.S.tracks=Array.from({length:1500},(_,i)=>h.core.makeTrack({title:'Track '+i,path:'/music/'+i+'.wav'}));
  let beats=0;const timer=setInterval(()=>beats++,0);
  await h.list.rebuild();clearInterval(timer);
  assert.equal(h.list.rows.length,1500);assert.ok(beats>=10,'list builder should yield between chunks');
  const building=h.list.rebuild();h.list.clearList();await building;
  assert.equal(h.core.S.tracks.length,0);
  assert.equal(h.w.document.querySelectorAll('#plist .row').length,0);
  assert.equal(h.w.document.querySelector('#plist').inert,false);
 }finally{h.dom.window.close()}
});
test('shuffle terminates even when the RNG always chooses zero',async()=>{
 const h=await setup();
 try{
  h.core.S.shuffle=true;h.core.S.cur=0;h.w.Math.random=()=>0;
  assert.equal(h.list.step(1),true);assert.notEqual(h.core.S.cur,0);
 }finally{h.dom.window.close()}
});
test('closing flushes the latest playlist and duplicate imports are ignored',async()=>{
 const h=await setup();
 try{
  h.list.clearList();
  h.list.addTracks([h.core.makeTrack({path:'/music/one.wav'}),h.core.makeTrack({path:'/music/one.wav'})]);
  assert.equal(h.core.S.tracks.length,1);
  assert.equal(await h.w.saveBeforeClose(),true);
  assert.equal(h.saves.at(-1).tracks.length,1);
 }finally{h.dom.window.close()}
});

test('failed state reads show a recovery message without overwriting saved settings',async()=>{
 const h=await setup(new Error('Stored settings cannot be read'));
 try{
  assert.ok(h.w.document.querySelector('[role="alert"]'));
  assert.equal(h.saves.length,0);
  assert.equal(h.w.saveBeforeClose,undefined);
 }finally{h.dom.window.close()}
});

test('radio pagination is bounded, deduplicated and ignores numeric markup',async()=>{
 const h=await setup();try{
  h.core.S.rdCountry='Test';h.w.fetch=async url=>{
   let u=new URL(String(url));if(u.searchParams.has('u'))u=new URL(u.searchParams.get('u'));
   if(u.pathname.endsWith('/servers'))return new Response('[]');
   const offset=Number(u.searchParams.get('offset'))||0;
   return new Response(JSON.stringify(Array.from({length:500},(_,i)=>({stationuuid:'s'+(offset+i),name:'Radio '+i,url:'https://example.com/'+(offset+i),bitrate:'<img id="injected" src=x>',country:'Test'}))));
  };
  await h.list.searchStations();for(let i=0;i<20;i++)await h.list.loadMore();
  assert.ok(h.core.S.radios.length<=2000);assert.equal(new Set(h.core.S.radios.map(x=>x.id)).size,h.core.S.radios.length);
  assert.equal(h.w.document.querySelectorAll('#rdlist .row').length,h.core.S.radios.length);assert.equal(h.w.document.querySelector('#injected'),null);assert.deepEqual(h.errors,[]);
 }finally{h.dom.window.close()}
});
test('new radio searches abort obsolete requests and display the newest results',async()=>{
 const h=await setup();try{
  let started,aborted=false;const began=new Promise(r=>started=r);
  h.w.fetch=async(url,options={})=>{
   let u=new URL(String(url));if(u.searchParams.has('u'))u=new URL(u.searchParams.get('u'));
   if(u.pathname.endsWith('/servers'))return new Response('[]');
   if(u.searchParams.get('name')==='old')return new Promise((resolve,reject)=>{started();options.signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'))},{once:true});});
   return new Response(JSON.stringify([{name:'New station',stationuuid:'new',url:'https://example.com/new'}]));
  };
  h.core.S.rdQuery='old';const old=h.list.searchStations();await began;h.core.S.rdQuery='new';await h.list.searchStations();await old;
  assert.equal(aborted,true);assert.equal(h.core.S.radios[0].name,'New station');
 }finally{h.dom.window.close()}
});
test('repeated M3U imports do not accumulate duplicate channels',async()=>{
 const h=await setup();try{
  for(let i=0;i<30;i++)h.list.addChannels([{name:'Channel',url:'https://example.com/live.m3u8'}],'demo.m3u');
  assert.equal(h.core.S.channels.length,1);assert.equal(await h.w.saveBeforeClose(),true);assert.equal(h.saves.at(-1).channels.length,1);
 }finally{h.dom.window.close()}
});

async function library(h,names){
 h.list.clearList();
 h.list.addTracks(names.map(n=>h.core.makeTrack({title:n,path:'/music/'+n+'.wav'})));
 await sleep(20);
}
test('an unplayable track is marked and skipped, and playback stops when nothing plays',async()=>{
 const h=await setup();
 try{
  await library(h,['a','b','c']);
  h.list.select(0,true);await sleep(20);
  const audio=h.w.document.querySelector('#audioEl');
  audio.dispatchEvent(new h.w.Event('error'));await sleep(20);
  assert.equal(h.core.S.cur,1);assert.equal(h.core.S.playing,true);
  assert.ok(h.list.rows[0].classList.contains('dead'));
  audio.dispatchEvent(new h.w.Event('error'));await sleep(20);
  audio.dispatchEvent(new h.w.Event('error'));await sleep(20);
  assert.equal(h.core.S.playing,false);
  assert.equal(h.w.document.querySelector('#fmtTxt').textContent,'UNPLAYABLE');
  audio.dispatchEvent(new h.w.Event('playing'));
  assert.ok(!h.list.rows[2].classList.contains('dead'));
  assert.deepEqual(h.errors,[]);
 }finally{h.dom.window.close()}
});
test('removing the current track continues with the next one, or the previous at the end',async()=>{
 const h=await setup();
 try{
  await library(h,['a','b','c']);
  h.list.select(1);h.list.removeRow(h.list.rows[1]);
  assert.equal(h.core.S.tracks[h.core.S.cur].title,'c');
  h.list.removeRow(h.list.rows[h.core.S.cur]);
  assert.equal(h.core.S.tracks[h.core.S.cur].title,'a');
 }finally{h.dom.window.close()}
});
test('keyboard shortcuts open the lyrics and equalizer panels like the buttons',async()=>{
 const h=await setup();
 try{
  const key=code=>h.w.document.body.dispatchEvent(new h.w.KeyboardEvent('keydown',{code,bubbles:true}));
  assert.equal(h.core.S.eqCollapsed,true);
  key('KeyL');
  assert.equal(h.core.S.lyricsMode,true);assert.equal(h.core.S.eqCollapsed,false);
  key('KeyE');
  assert.equal(h.core.S.lyricsMode,false);assert.equal(h.core.S.eqCollapsed,false);
  h.w.document.querySelector('#presets [data-preset="ROCK"]').click();
  assert.equal(h.core.S.preset,'ROCK');
 }finally{h.dom.window.close()}
});
test('a damaged settings file is reported after starting with defaults',async()=>{
 const h=await setup(null,{state_recovery:'/home/u/.config/app/state.json.broken-1'});
 try{
  for(let i=0;i<50&&!h.alerts.length;i++)await sleep(10);
  assert.equal(h.alerts.length,1);assert.match(h.alerts[0],/state\.json\.broken-1/);
  assert.equal(h.w.document.querySelector('[role="alert"]'),null);
 }finally{h.dom.window.close()}
});
const click=(h,k)=>h.w.document.querySelector('.cap[data-k="'+k+'"]').click();
test('the music track and position survive a trip to video or TV mode',async()=>{
 const h=await setup();
 try{
  h.list.clearList();
  h.list.addTracks(['a.mp3','b.mp3','v.mp4'].map(n=>h.core.makeTrack({title:n,path:'/m/'+n,kind:n.endsWith('mp4')?'video':'audio',dur:200})));
  await sleep(20);
  h.list.select(1);h.core.S.pos=0.4;
  click(h,'tv');await sleep(20);
  assert.equal(h.core.S.tracks[h.core.S.cur].title,'v.mp4');
  h.core.S.pos=0.75;click(h,'tv');await sleep(20);
  assert.equal(h.core.S.tracks[h.core.S.cur].title,'b.mp3');assert.equal(h.core.S.pos,0.4);
  click(h,'tv2');await sleep(20);click(h,'music');await sleep(20);
  assert.equal(h.core.S.tracks[h.core.S.cur].title,'b.mp3');assert.equal(h.core.S.pos,0.4);
 }finally{h.dom.window.close()}
});
test('a TV channel that cannot be opened shows NO SIGNAL and is marked',async()=>{
 const h=await setup();
 try{
  click(h,'tv2');await sleep(20);
  h.list.addChannels([{name:'Broken',url:'https://example.com/live.m3u8'}]);await sleep(20);
  h.list.selectChannel(0);
  const screen=h.w.document.querySelector('#screen');
  assert.ok(screen.classList.contains('live'));
  h.w.document.querySelector('#videoEl').dispatchEvent(new h.w.Event('error'));
  assert.ok(!screen.classList.contains('live'));assert.equal(h.core.S.playing,false);
  assert.ok(h.list.chRows[0].classList.contains('dead'));
  assert.equal(h.w.document.querySelector('#fmtTxt').textContent,'NO SIGNAL');
  h.list.selectChannel(0);
  assert.ok(!h.list.chRows[0].classList.contains('dead'));
  assert.deepEqual(h.errors,[]);
 }finally{h.dom.window.close()}
});
test('the first import replaces the demo playlist',async()=>{
 const h=await setup();
 try{
  assert.equal(h.core.S.tracks.length,8);
  h.list.addTracks([h.core.makeTrack({title:'mine',path:'/m/mine.mp3'})]);await sleep(20);
  assert.equal(h.core.S.tracks.length,1);assert.equal(h.core.S.tracks[0].title,'mine');assert.equal(h.core.S.cur,0);
 }finally{h.dom.window.close()}
});
test('shortcuts do nothing while a dialog is open, and F focuses the visible search',async()=>{
 const h=await setup();
 try{
  const key=code=>h.w.document.body.dispatchEvent(new h.w.KeyboardEvent('keydown',{code,bubbles:true}));
  h.w.document.querySelector('#dlgAsk').classList.add('on');
  key('ArrowDown');key('Space');
  assert.equal(h.core.S.cur,0);assert.equal(h.core.S.playing,false);
  h.w.document.querySelector('#dlgAsk').classList.remove('on');
  click(h,'radio');await sleep(20);key('KeyF');
  assert.equal(h.w.document.activeElement.id,'rdSearch');
 }finally{h.dom.window.close()}
});
test('the add-channel dialog completes bare addresses and rejects invalid ones',async()=>{
 const h=await setup();
 try{
  const $=s=>h.w.document.querySelector(s);
  click(h,'tv2');await sleep(20);
  $('#btnAddCh').click();$('#chName').value='Bare';$('#chUrl').value='radio.example/stream';$('#chSave').click();
  await sleep(20);
  assert.equal(h.core.S.channels[0].url,'http://radio.example/stream');assert.ok(!$('#dlgCh').classList.contains('on'));
  $('#btnAddCh').click();$('#chUrl').value='not a stream';$('#chSave').click();
  assert.ok($('#dlgCh').classList.contains('on'));assert.ok($('#chUrl').classList.contains('bad'));
  assert.equal(h.core.S.channels.length,1);
 }finally{h.dom.window.close()}
});
test('adding music while the radio is shown does not take over the player',async()=>{
 const h=await setup();
 try{
  const audio=h.w.document.querySelector('#audioEl');
  click(h,'radio');await sleep(20);
  h.list.clearList();h.list.addTracks([h.core.makeTrack({title:'new',path:'/m/new.mp3',dur:100})]);await sleep(20);
  assert.equal(audio.getAttribute('src'),null);
  assert.equal(h.w.document.querySelector('#albumTxt').textContent,'—');
  assert.equal(h.w.document.querySelector('#tRem').textContent,'-00:00');
  click(h,'music');await sleep(20);
  assert.match(audio.getAttribute('src')||'',/\/file\?src=/);
 }finally{h.dom.window.close()}
});
test('empty region lists are reported instead of opening an empty picker',async()=>{
 const h=await setup();
 try{
  h.core.S.rdCountry='Nowhere';click(h,'radio');await sleep(20);
  h.w.document.querySelector('#rdState').click();
  for(let i=0;i<50&&h.w.document.querySelector('#rdInfo').textContent!=='NO REGIONS AVAILABLE';i++)await sleep(10);
  assert.equal(h.w.document.querySelector('#rdInfo').textContent,'NO REGIONS AVAILABLE');
  assert.ok(!h.w.document.querySelector('#pick').classList.contains('on'));
 }finally{h.dom.window.close()}
});
test('sources outside the audio chain show the EQ as bypassed and the real volume',async()=>{
 const h=await setup();
 try{
  h.list.addTracks([h.core.makeTrack({title:'x',path:'/m/x.mp3',dur:100})]);await sleep(20);
  h.core.S.volume=0.9;h.core.emit('volume:changed');
  await sleep(300);
  assert.ok(h.w.document.body.classList.contains('dsp-bypass'));
  assert.equal(h.w.document.querySelector('#volRead').textContent,'0.0 dB');
 }finally{h.dom.window.close()}
});
test('dragging a window edge strip resizes the frameless window',async()=>{
 const h=await setup(null,{win_resize_edges:['r','b','rb']});
 try{
  await sleep(20);
  const calls=[],original=h.w.KHX.invoke;
  h.w.KHX.invoke=async(cmd,args)=>{if(cmd==='win_resize'){calls.push(args);return true;}return original(cmd,args);};
  assert.equal(h.w.document.querySelectorAll('.resize-edge').length,3);
  const right=h.w.document.querySelector('.resize-edge.e-r');
  const send=(type,x)=>right.dispatchEvent(new h.w.MouseEvent(type,{bubbles:true,button:0,screenX:x,screenY:300}));
  send('pointerdown',500);send('pointermove',560);await sleep(20);send('pointerup',620);await sleep(20);
  assert.equal(calls[0].start,true);
  assert.equal(calls.at(-1).edge,'r');assert.equal(calls.at(-1).dx,120);assert.equal(calls.at(-1).dy,0);
  send('pointermove',900);await sleep(20);
  assert.equal(calls.at(-1).dx,120,'moves after release must not resize');
 }finally{h.dom.window.close()}
});
