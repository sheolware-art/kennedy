import { webUrl } from "./net.js";
export const MAX_STATIONS = 2000;
export const MAX_PLAY_URLS = 300;
export const RADIO_CACHE_BYTES = 1024 * 1024;
const text = (v, max=512) => typeof v === "string" ? v.slice(0,max) : "";
const number = (v,max) => Number.isFinite(v) ? Math.max(0,Math.min(max,v)) : 0;
export function station(raw){
 if (!raw || typeof raw.name !== "string") return null;
 const url=webUrl(raw.url_resolved || raw.url); if(!url)return null;
 const out={url};
 for(const k of ["name","country","countryCode","state","codec","tags","language","langCodes","regionCode","checked"])out[k]=text(raw[k]);
 out.name=out.name.trim()||"STATION";out.id=text(raw.stationuuid||raw.id,256);
 for(const k of ["urlAlt","favicon","homepage"])out[k]=webUrl(raw[k]);
 for(const k of ["bitrate","votes","clicks","trend"])out[k]=number(raw[k],k==="bitrate"?100000:1e12);
 out.hls=raw.hls===true||raw.hls===1;out.online=raw.online!==false;out.sslError=raw.sslError===true;
 if(Number.isFinite(raw.lat))out.lat=Math.max(-90,Math.min(90,raw.lat));
 if(Number.isFinite(raw.lon))out.lon=Math.max(-180,Math.min(180,raw.lon));
 return out;
}
export function rememberUrl(store,key,url,proxy){
 if(typeof key!=="string"||!key||key.length>16384||!webUrl(url))return;
 delete store[key];Object.defineProperty(store,key,{value:{u:url,p:proxy?1:0},enumerable:true,configurable:true,writable:true});
 const keys=Object.keys(store);for(let i=0;i<keys.length-MAX_PLAY_URLS;i++)delete store[keys[i]];
 while(new TextEncoder().encode(JSON.stringify(store)).length>256*1024)delete store[Object.keys(store)[0]];
}
export function trimRadioCache(raw,now=Date.now()){
 const out=Object.create(null);if(!raw||typeof raw!=="object")return out;
 let bytes=2;
 const entries=Object.entries(raw).filter(([k,v])=>(k==="countries"||k==="tags"||(k.startsWith("states:")&&k.length<=520))&&v&&Number.isFinite(v.t)&&v.t<=now&&now-v.t<30*86400000&&Array.isArray(v.items)).sort((a,b)=>b[1].t-a[1].t);
 for(const [key,value] of entries){
  if(Object.keys(out).length>=20)break;
  const items=value.items.slice(0,5000).filter(x=>x&&typeof x.label==="string"&&typeof x.value==="string").map(x=>({label:text(x.label),value:text(x.value),count:number(x.count,1e12)}));
  const slot={t:value.t,items},size=new TextEncoder().encode(JSON.stringify({[key]:slot})).length;
  if(bytes+size>RADIO_CACHE_BYTES)continue;bytes+=size;out[key]=slot;
 }
 return out;
}
const mediaData=new Map();let mediaBytes=0;
export function forgetTrackData(t){
 if(!t)return;mediaBytes-=mediaData.get(t)||0;mediaData.delete(t);
 t.cover=t.lyrics=t.peaks=null;t.coverTried=t.peaksTried=false;
}
export function retainTrackData(t,key,value){
 t[key]=value;mediaBytes-=mediaData.get(t)||0;mediaData.delete(t);
 const bytes=(t.cover?.length||0)*2+(t.peaks?.length||0)*8+(t.lyrics?JSON.stringify(t.lyrics).length*2:0)+1;
 mediaData.set(t,bytes);mediaBytes+=bytes;
 while(mediaData.size>1&&(mediaData.size>8||mediaBytes>8*1024*1024))forgetTrackData(mediaData.keys().next().value);
}
