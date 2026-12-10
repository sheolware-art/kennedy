const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const security = require('../electron/security');
const root = path.join(__dirname, '..');

function windowMock() {
 const frame = { url: 'http://127.0.0.1:4321/' };
 return { isDestroyed: () => false, webContents: { id: 7, mainFrame: frame } };
}
test('IPC accepts only the main app frame of the current window', () => {
 const win=windowMock(), event={sender:win.webContents,senderFrame:win.webContents.mainFrame};
 assert.equal(security.trustedSender(event,win,4321),true);
 for(const url of ['http://127.0.0.1:4321/?u=https://evil.invalid','http://127.0.0.1:4321/px/https/evil.invalid/a','http://127.0.0.1:4322/','http://localhost:4321/','file:///tmp/app.html']) {
  win.webContents.mainFrame.url=url;
  assert.equal(security.trustedSender(event,win,4321),false,url);
 }
 win.webContents.mainFrame.url='http://127.0.0.1:4321/';
 assert.equal(security.trustedSender({...event,sender:{}},win,4321),false);
 assert.equal(security.trustedSender({...event,senderFrame:{url:event.senderFrame.url}},win,4321),false);
});
test('token never leaves the app origin; dynamic pages and scripts are blocked',()=>{
 const win=windowMock();
 const req={url:'http://127.0.0.1:4321/cmd/load_state',webContentsId:7,resourceType:'xhr',requestHeaders:{}};
 assert.equal(security.requestHeaders(req,win,4321,'secret').requestHeaders['X-Kennedy-Token'],'secret');
 assert.equal(security.requestHeaders({...req,webContentsId:8},win,4321,'secret').cancel,true);
 for(const resourceType of ['mainFrame','subFrame','script'])
  assert.equal(security.requestHeaders({...req,resourceType},win,4321,'secret').cancel,true);
 const external=security.requestHeaders({...req,url:'https://example.com/',requestHeaders:{'x-kennedy-token':'secret'}},win,4321,'secret');
 assert.equal(Object.keys(external.requestHeaders).length,0);
 assert.ok(security.requestHeaders({...req,url:'http://127.0.0.1:4321/js/main.js',resourceType:'script'},win,4321,'secret').requestHeaders);
});

test('preload rejects command traversal and limits concurrent requests',async()=>{
 let api,release;
 const stalled=new Promise(resolve=>{release=resolve});
 const ctx=vm.createContext({AbortController,setTimeout,clearTimeout,console,URL,window:{addEventListener(){}},
  require(name){assert.equal(name,'electron');return {contextBridge:{exposeInMainWorld(_name,value){api=value}},ipcRenderer:{invoke:async()=>4321,on(){}},webUtils:{}}},
  fetch:()=>stalled});
 vm.runInContext(fs.readFileSync(path.join(root,'electron/preload.js'),'utf8'),ctx);
 await assert.rejects(api.invoke('../file?src=secret'),/Unknown command/);
 const pending=Array.from({length:16},()=>api.invoke('load_state'));
 await assert.rejects(api.invoke('load_state'),/Too many/);
 release({ok:true,json:async()=>null});
 await Promise.all(pending);
});

async function netModule(fetch) {
 const context=vm.createContext({fetch,AbortController,TextDecoder,setTimeout,clearTimeout,URL});
 const module=new vm.SourceTextModule(fs.readFileSync(path.join(root,'src/js/net.js'),'utf8'),{context});
 await module.link(()=>{});await module.evaluate();return module.namespace;
}
test('network reader caps chunked bodies and cancels them',async()=>{
 let cancelled=false;
 const net=await netModule(async()=>({ok:true,headers:new Headers(),body:new ReadableStream({
  pull(c){c.enqueue(new Uint8Array(32));},cancel(){cancelled=true;}
 })}));
 await assert.rejects(net.fetchLimited('https://example.com/',{maxBytes:64}),/too large/i);
 assert.ok(cancelled);
});
test('network reader deadline cancels a connection without headers',async()=>{
 const net=await netModule((_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')))));
 await assert.rejects(net.fetchLimited('https://example.com/',{timeout:25}),/aborted/);
});
test('network URL parser rejects executable schemes and embedded credentials',async()=>{
 const net=await netModule(()=>{});
 for(const value of ['javascript:alert(1)','file:///etc/passwd','data:text/html,x','http://user:pass@example.com/',null,{}]) assert.equal(net.webUrl(value),'');
 assert.equal(net.webUrl('https://example.com/radio'),'https://example.com/radio');
});

test('network deadline also covers a stalled response body',async()=>{
 const net=await netModule(async(_url,{signal})=>({ok:true,headers:new Headers(),body:new ReadableStream({
  start(controller){signal.addEventListener('abort',()=>controller.error(new Error('body aborted')));}
 })}));
 await assert.rejects(net.fetchLimited('https://example.com/',{timeout:25}),/body aborted/);
});
