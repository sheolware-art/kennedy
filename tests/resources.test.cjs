const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const resource=()=>import(pathToFileURL(path.join(__dirname,'../src/js/resources.js')));
test('10,000 station addresses remain bounded and prototype-safe',async()=>{
 const r=await resource(),store=Object.create(null);
 for(let i=0;i<10000;i++)r.rememberUrl(store,'s'+i,'https://example.com/'+i,false);
 assert.equal(Object.keys(store).length,300);assert.equal(store.s0,undefined);
 r.rememberUrl(store,'s9700','https://example.com/latest',true);r.rememberUrl(store,'__proto__','https://example.com/proto',false);
 assert.equal(Object.getPrototypeOf(store),null);assert.ok(Object.hasOwn(store,'__proto__'));assert.ok(store.s9700);assert.equal(store.s9701,undefined);
 r.rememberUrl(store,'bad','javascript:alert(1)',false);assert.equal(store.bad,undefined);
 for(let i=0;i<100;i++)r.rememberUrl(store,'large'+i,'https://example.com/'+String(i)+'x'.repeat(12000),false);
 assert.ok(Buffer.byteLength(JSON.stringify(store))<=256*1024);
});
test('radio cache enforces byte/count/age limits and sanitizes remote data',async()=>{
 const r=await resource(),raw={},now=Date.now();
 for(let i=0;i<100;i++)raw['states:'+i]={t:now-i,items:Array.from({length:300},(_,j)=>({label:'Region '+j+'é'.repeat(150),value:'V'+j,count:'<img src=x>'}))};
 raw.tags={t:now+999999,items:[]};const clean=r.trimRadioCache(raw,now);
 assert.ok(Object.keys(clean).length<=20&&Object.keys(clean).length>0);assert.ok(Buffer.byteLength(JSON.stringify(clean))<=r.RADIO_CACHE_BYTES);
 assert.equal(clean.tags,undefined);assert.equal(Object.values(clean)[0].items[0].count,0);assert.equal(Object.keys(r.trimRadioCache(clean,now+31*86400000)).length,0);
});
test('500 cover and lyrics changes release data even while tracks remain in the library',async()=>{
 const r=await resource(),tracks=[];
 for(let i=0;i<500;i++){const t={title:'Keep '+i,coverPath:'/keep/'+i,coverTried:true,peaksTried:true};tracks.push(t);r.retainTrackData(t,'cover','x'.repeat(1024*1024));r.retainTrackData(t,'lyrics',{lines:[{s:'lyrics'.repeat(500)}]});r.retainTrackData(t,'peaks',Array(800).fill(20));}
 assert.ok(tracks.filter(t=>t.cover).length<=4);assert.equal(tracks[0].cover,null);assert.equal(tracks[0].lyrics,null);assert.equal(tracks[0].peaks,null);
 assert.equal(tracks[0].coverTried,false);assert.equal(tracks[0].coverPath,'/keep/0');tracks.forEach(r.forgetTrackData);assert.equal(tracks.filter(t=>t.cover||t.lyrics||t.peaks).length,0);
});
test('station records reject executable URLs, numeric HTML and unused payloads',async()=>{
 const {station}=await resource(),s=station({name:'Radio',url:'https://example.com/live',bitrate:'<img src=x>',codec:{bad:1},extra:'x'.repeat(100000),favicon:'javascript:alert(1)'});
 assert.equal(s.bitrate,0);assert.equal(s.codec,'');assert.equal(s.favicon,'');assert.equal(s.extra,undefined);assert.equal(station({name:'bad',url:'http://user:password@example.com'}),null);
});
