const {app,dialog}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'kennedy-electron-'));
app.setPath('userData',profile);process.env.XDG_CONFIG_HOME=profile;process.env.APPDATA=profile;
let finished=false;
const timer=setTimeout(()=>finish(new Error('Electron startup deadline exceeded')),15000);
function finish(error){
 if(finished)return;finished=true;clearTimeout(timer);
 if(error)console.error(error.stack||error);else console.log('PASS: native bridge, startup, save/load, ephemeral session and zero HTTP cache');
 app.exit(error?1:0);
}
dialog.showErrorBox=(_title,message)=>finish(new Error(message));
if(process.env.KENNEDY_TEST_NO_SINGLETON==='1'){
 console.log('TEST ENVIRONMENT: UNIX sockets unavailable; only the harness stubs the Electron singleton.');
 app.requestSingleInstanceLock=()=>true;
}
app.on('browser-window-created',(_event,win)=>{
 win.webContents.once('did-finish-load',async()=>{
  try{
   let result;
   for(let i=0;i<100;i++){
    result=await win.webContents.executeJavaScript('({ready:document.body.classList.contains("ready"),alert:!!document.querySelector("[role=alert]")})');
    if(result.ready)break;await new Promise(r=>setTimeout(r,50));
   }
   if(!result.ready||result.alert)throw new Error('UI startup failed');
   const port=await win.webContents.executeJavaScript('window.KHX.invoke("proxy_port")');
   if(!Number.isInteger(port)||port<=0)throw new Error('Native bridge unavailable');
   const saved=await win.webContents.executeJavaScript('window.KHX.invoke("save_state",{state:{v:2,tracks:[],emptyLibrary:true}})');
   const restored=await win.webContents.executeJavaScript('window.KHX.invoke("load_state")');
   if(!saved||restored.v!==2||!restored.emptyLibrary)throw new Error('Save/load failed');
   if(win.webContents.session.isPersistent())throw new Error('Session persisted');
   if(await win.webContents.session.getCacheSize()!==0)throw new Error('HTTP cache enabled');
   finish();
  }catch(error){finish(error);}
 });
});
require('../electron/main.js');
app.commandLine.appendSwitch('ozone-platform','headless');
