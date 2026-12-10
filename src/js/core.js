import { forgetTrackData } from "./resources.js";

export const BANDS_A = [
  "20", "31.5", "50", "80", "125", "200", "315", "500",
"800", "1.25k", "2k", "3.15k", "5k", "8k", "12.5k"
];

export const BANDS_EQ = [
  "31.5", "63", "125", "250", "500",
"1k", "2k", "4k", "8k", "16k"
];

export const EQ_RANGE_DB = 24;

export const RADIO_MIRRORS = "https://de1.api.radio-browser.info/json/servers";
export const RADIO_MIRRORS_ALT = "https://de2.api.radio-browser.info/json/servers";

export const RADIO_SEED = [
  "https://de1.api.radio-browser.info",
"https://de2.api.radio-browser.info",
"https://at1.api.radio-browser.info"
];

export const RADIO_LIMIT = 300;

export const RADIO_DEFAULTS = {
  mirrors: [RADIO_MIRRORS, RADIO_MIRRORS_ALT],
  seed: RADIO_SEED,
  limit: RADIO_LIMIT,
  retries: 3,
  cacheDays: 7,
  strong: 6,
  msStrong: 6000,
  msWeak: 2500,
  probe: true,
  eq: true
};

export const ACCENTS = {
  ICE: { hex: "#7fd4ff", rgb: "127,212,255" },
  MINT: { hex: "#5cf2a8", rgb: "92,242,168" },
  AMBER: { hex: "#ffb340", rgb: "255,179,64" },
  ROSE: { hex: "#ff7a9c", rgb: "255,122,156" },
  VIOLET: { hex: "#b98bff", rgb: "185,139,255" }
};

export function applyAccent(name){
  const valid = Object.hasOwn(ACCENTS, name);
  const c = valid ? ACCENTS[name] : ACCENTS.ICE;
  S.accent = valid ? name : "ICE";

  const r = document.documentElement.style;
  r.setProperty("--ice", c.hex);
  r.setProperty("--ice-rgb", c.rgb);

  return S.accent;
}

export const PRESETS = {
  FLAT: [.5, .5, .5, .5, .5, .5, .5, .5, .5, .5],
  ROCK: [.78, .72, .6, .46, .42, .5, .62, .74, .8, .78],
  JAZZ: [.62, .58, .52, .56, .6, .62, .56, .6, .66, .64],
  VOCAL: [.42, .44, .5, .62, .74, .76, .68, .58, .5, .46],
  BASS: [.92, .86, .74, .6, .5, .46, .44, .44, .46, .5],
  LIVE: [.56, .6, .64, .6, .56, .6, .66, .7, .68, .6]
};

export const VOL_MIN_DB = -60;
export const VOL_MID_DB = -6;
export const VOL_BOOST_DB = 6;

export const volDb = p => {
  if (p <= .005) return -Infinity;

  return p <= .5
  ? VOL_MIN_DB + (VOL_MID_DB - VOL_MIN_DB) * (2 * p)
  : VOL_MID_DB + (VOL_BOOST_DB - VOL_MID_DB) * (2 * p - 1);
};

export const volAmp = p =>
p <= .005 ? 0 : Math.pow(10, volDb(p) / 20);

export const PISTON_H = 13;
export const ENABLE_DSP = true;
export const FFT_SIZE = 2048;

export const AUDIO_EXT = [
  "mp3", "m4a", "m4b", "aac", "flac", "wav", "ogg", "oga", "opus",
"aif", "aiff", "alac"
];

export const VIDEO_EXT = [
  "mp4", "m4v", "mkv", "webm", "mov", "avi"
];

export const DEMO_TRACKS = [
  ["Night Ferry", "The Halden Quartet", "Harbor Lights · 1978", "7:20"],
["Slow Rain on Glass", "Marlowe & Vance", "Coastal Drive · 1971", "7:09"],
["Blue Hour Theme", "Ezra Coleby Trio", "Late Set · 1959", "9:22"],
["Brass Pocket", "The Corwin Five", "First Groove · 1969", "3:04"],
["Neon Avenue", "Lumen Drift", "Afterglow · 2011", "4:03"],
["Gece Treni", "Mavi Kuyu Orkestrası", "Uzak Şehir · 1981", "4:41"],
["Five Lanterns", "Dale Brennick Quartet", "Odd Meter · 1959", "5:24"],
["Glass Hours", "Northwave Collective", "Deep Water · 1998", "5:29"]
];

export const LYRICS_DEMO = [
  "Add a matching .lrc file next to the track"
];

export function fold(text){
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ı/g, "i");
}

const TURKISH = /ı|[cgosuCGOSUI][\u0306\u0307\u0308\u0327]/;
export const turkish = text => TURKISH.test(String(text || "").normalize("NFD"));
export function upper(text){
  const s = String(text || "");
  return turkish(s) ? s.toLocaleUpperCase("tr") : s.toUpperCase();
}

export function langOf(el, text){
  if (!el) return;
  if (turkish(text ?? el.textContent)) el.lang = "tr";
  else el.removeAttribute("lang");
}

export const $ = (sel, root = document) =>
root.querySelector(sel);

export const $$ = (sel, root = document) =>
[...root.querySelectorAll(sel)];

export const clamp = (v, a = 0, b = 1) =>
Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : a;

export const esc = s => String(s).replace(/[&<>"]/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;"
}[c]));

export const secOf = s => {
  const p = String(s).split(":").map(Number);

  return p.length === 3
  ? (p[0] || 0) * 3600 + (p[1] || 0) * 60 + (p[2] || 0)
  : (p[0] || 0) * 60 + (p[1] || 0);
};

export const mmss = t =>
Math.floor(t / 60) + ":" +
String(Math.floor(t % 60)).padStart(2, "0");

export const fmt = t => {
  const n = Math.max(0, Math.floor(Number(t) || 0));
  const s = n % 60;
  const d = Math.floor(n / 60) % 60;
  const h = Math.floor(n / 3600);
  const dd = String(d).padStart(2, "0");
  const ss = String(s).padStart(2, "0");

  return h > 0 ? h + ":" + dd + ":" + ss : dd + ":" + ss;
};

export const extOf = p => {
  const m = /\.([A-Za-z0-9]+)\s*$/.exec(String(p));
  return m ? m[1].toLowerCase() : "";
};

export const baseOf = p =>
String(p).split(/[\\/]/).pop();

export function seeded(seed){
  let s = (seed >>> 0) || 1;

  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export function hash(str){
  let h = 2166136261;

  for (let i = 0; i < str.length; i++){
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return h >>> 0;
}

export function shape(n, seed){
  const rnd = seeded(seed);
  const out = [];
  let v = .5;

  for (let i = 0; i < n; i++){
    const t = n > 1 ? i / (n - 1) : 0;
    const env = Math.pow(
      Math.sin(Math.PI * clamp(t * 1.05 - .015)),
                         .4
    );

    v = v * .6 + rnd() * .4;

    const beat = 1 + .2 * Math.sin(t * n * .55);
    out.push(clamp(v * beat * env, .1, 1));
  }

  return out;
}

export function debounce(fn, ms = 400){
  let t = null;

  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export function guessFromName(name){
  const base = String(name)
  .replace(/\.[^.]+$/, "")
  .replace(/_/g, " ")
  .trim();

  const parts = base.split(/\s+[-–—]\s+/);

  if (parts.length >= 2){
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(" - ").trim()
    };
  }

  return { artist: "LOCAL FILE", title: base };
}

let _id = 0;

export const uid = () =>
"t" + (++_id) + "_" + Date.now().toString(36);

const map = new Map();

export function on(name, fn){
  if (!map.has(name)) map.set(name, new Set());
  map.get(name).add(fn);
  return () => off(name, fn);
}

export function off(name, fn){
  const s = map.get(name);
  if (s) s.delete(fn);
}

export function emit(name, payload){
  const s = map.get(name);
  if (!s) return;

  for (const fn of [...s]){
    try {
      fn(payload);
    } catch (e){
      console.error("[bus] listener failed for " + name + ":", e);
    }
  }
}

export const S = {
  tracks: [],
  cur: 0,

  pos: 0,
  playing: false,
  shuffle: false,
  repeat: false,

  volume: .5,
  bright: .5,
  blend: "off",
  level: false,
  sleepAt: 0,
  eq: PRESETS.FLAT.slice(),
  accent: "ICE",
  preset: "FLAT",

  tv: false,
  lastVideoPath: "",
  lastVideoPos: 0,
  lastVideoPlaying: false,
  lastAudioPath: "",
  lastAudioPos: 0,
  lyricsMode: false,
  eqCollapsed: true,

  query: "",
  folder: "",
  favOnly: false,
  folderOrder: [],

  channels: [],
  curCh: -1,
  tvList: false,
  chQuery: "",
  chGroup: "",
  chFavOnly: false,

  radios: [],
  curRadio: -1,
  rdList: false,
  rdQuery: "",
  rdCountry: "",
  rdState: "",
  rdTag: "",
  meter: "spec",
  rdFavOnly: false,
  radioFavs: [],
  playUrls: {}
};

export const track = () => S.tracks[S.cur] || null;
export const hasList = () => S.tracks.length > 0;

const HOST = typeof window !== "undefined" ? window.KHX : null;

export const NATIVE = !!(
  HOST && typeof HOST.invoke === "function"
);

export async function invoke(cmd, args){
  if (!NATIVE) throw new Error("no shell bridge: " + cmd);
  return HOST.invoke(cmd, args || {});
}

let filePort = 0;

export async function initProxy(){
  if (!NATIVE) return 0;

  try {
    filePort = (await invoke("proxy_port")) || 0;
  } catch (e){
    filePort = 0;
  }

  if (!filePort) console.warn("[file] no local server");
  return filePort;
}

export function fileUrl(path){
  if (!path) return "";
  if (!NATIVE || !filePort) return path;

  return "http://127.0.0.1:" + filePort +
  "/file?src=" + encodeURIComponent(path);
}

export function makeTrack(o){
  o = o && typeof o === "object" ? { ...o } : {};

  for (const key of [
    "id", "title", "artist", "album", "durText", "path", "url",
    "folder", "kind", "fmt", "rate", "cover", "coverPath", "objectUrl"
  ]){
    if (typeof o[key] !== "string") o[key] = "";
  }

  const dur = Number.isFinite(o.dur) ? Math.max(0, o.dur) : 0;

  const path = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(o.path)
  ? o.path.replace(/\\/g, "/")
  : o.path;

  const slash = path.lastIndexOf("/");
  let folder = o.folder || "";

  if (slash >= 0){
    folder = path.slice(0, slash) || "/";
    if (/^[A-Za-z]:$/.test(folder)) folder += "/";
  }

  return {
    id: o.id || uid(),
    title: o.title || "—",
    artist: o.artist || "",
    album: o.album || "",
    dur,
    durText: o.durText || (dur ? mmss(dur) : "0:00"),
    path: o.path || "",
    url: o.url || (o.path ? fileUrl(o.path) : ""),
    folder,
    kind: o.kind || "audio",
    fmt: o.fmt || "",
    rate: o.rate || "",
    bitrate: Number(o.bitrate) || 0,
    fav: !!o.fav,
    peaks: Array.isArray(o.peaks)
    ? o.peaks.slice(0, 2000).map(v => clamp(v, 0, 255))
    : null,
    peaksTried: false,
    durTried: false,
    cover: o.cover || null,
    coverPath: o.coverPath || null,
    coverTried: false,
    levelDb: Number.isFinite(o.level) ? o.level : null,
    levelStale: Number.isFinite(o.level) && o.levelV !== LEVEL_VERSION,
    levelTried: false,
    lyrics: null,
    objectUrl: o.objectUrl || ""
  };
}

let browserImport = 0;

function tracksFromFiles(files){
  const source = "Import " + (++browserImport);

  return files.map(f => {
    const url = URL.createObjectURL(f);
    const g = guessFromName(f.name);
    const rel = (f.webkitRelativePath || "").split("/");
    const name = rel.length > 1 ? rel[rel.length - 2] : "LOCAL FILES";
    const directory = rel.slice(0, -1).join("/") || "LOCAL FILES";
    const ext = extOf(f.name);

    return makeTrack({
      title: g.title,
      artist: g.artist,
      album: name,
      url,
      folder: source + "/" + directory,
      kind: VIDEO_EXT.includes(ext) ? "video" : "audio",
                     fmt: ext.toUpperCase(),
                     objectUrl: url
    });
  });
}

export function releaseTrack(t){
  if (!t) return;

  forgetTrackData(t);

  if (!t.objectUrl) return;

  const url = t.objectUrl;
  t.objectUrl = "";

  if (t.url === url) t.url = "";

  try {
    URL.revokeObjectURL(url);
  } catch (_){}
}

function pickWithInput(input){
  return new Promise(resolve => {
    const done = () => {
      const files = [...(input.files || [])];

      input.value = "";
      input.removeEventListener("change", done);
      input.removeEventListener("cancel", cancel);

      const ok = files.filter(f => {
        const e = extOf(f.name);

        return AUDIO_EXT.includes(e) ||
        VIDEO_EXT.includes(e) ||
        (f.type && (
          f.type.startsWith("audio/") ||
          f.type.startsWith("video/")
        ));
      });

      ok.sort((a, b) =>
      (a.webkitRelativePath || a.name).localeCompare(
        b.webkitRelativePath || b.name,
        "tr"
      )
      );

      resolve(tracksFromFiles(ok));
    };

    const cancel = () => {
      input.value = "";
      done();
    };

    input.addEventListener("cancel", cancel, { once: true });
    input.addEventListener("change", done);
    input.click();
  });
}

export async function addFiles(kind = "audio"){
  const video = kind === "video";

  if (!NATIVE){
    const input = $("#fileInput");

    input.accept = video
    ? "video/*,.mkv,.avi,.m4v,.mov,.webm"
    : "audio/*";

    const tracks = await pickWithInput(input);

    return tracks.filter(t =>
    video ? t.kind === "video" : t.kind !== "video"
    );
  }

  const paths = await invoke("pick_audio_files", {
    kind: video ? "video" : "audio"
  });

  if (!paths || !paths.length) return [];

  const tracks = await scanTracks(paths);

  return tracks.filter(t =>
  video ? t.kind === "video" : t.kind !== "video"
  );
}

export async function addDropped(files){
  const list = [...(files || [])];
  if (!list.length) return [];

  if (NATIVE){
    const bridge = window.KHX;
    const paths = [];

    list.forEach(f => {
      const p = bridge && bridge.filePath
      ? bridge.filePath(f)
      : (f.path || "");

      if (p) paths.push(p);
    });

      if (!paths.length) return [];
      return scanTracks(paths);
  }

  const ok = list.filter(f => {
    const e = extOf(f.name);

    return AUDIO_EXT.includes(e) ||
    VIDEO_EXT.includes(e) ||
    (f.type && (
      f.type.startsWith("audio/") ||
      f.type.startsWith("video/")
    ));
  });

  ok.sort((a, b) =>
  (a.webkitRelativePath || a.name).localeCompare(
    b.webkitRelativePath || b.name,
    "tr"
  )
  );

  return tracksFromFiles(ok);
}

export async function addFolder(){
  if (!NATIVE) return pickWithInput($("#folderInput"));

  const dir = await invoke("pick_folder");
  if (!dir) return [];

  return scanTracks([dir]);
}

async function scanTracks(paths){
  const result = await invoke("scan_paths", { paths });

  if (result?.truncated){
    window.alert(
      "The scan reached its safety limit (10,000 files or 90 seconds). " +
      "Some files were not added. Import smaller folders to continue."
    );
  }

  const tracks = Array.isArray(result) ? result : result?.tracks;
  return Array.isArray(tracks) ? tracks.map(makeTrack) : [];
}

function probeImage(url){
  return new Promise(res => {
    if (!url) return res(null);

    const im = new Image();

    const finish = value => {
      clearTimeout(timer);
      im.onload = im.onerror = null;
      if (!value) im.src = "";
      res(value);
    };

    const timer = setTimeout(() => finish(null), 10000);

    im.onload = () => finish(im.naturalWidth > 0 ? url : null);
    im.onerror = () => finish(null);
    im.src = url;
  });
}

export function coverUrl(path){
  if (!NATIVE || !path || !filePort) return "";

  return "http://127.0.0.1:" + filePort +
  "/cover?src=" + encodeURIComponent(path);
}

export async function embeddedCover(path){
  if (!NATIVE || !path) return null;

  const url = coverUrl(path);
  if (url) return probeImage(url);

  try {
    return await invoke("cover_data", { path });
  } catch (e){
    console.warn("[cover]", e);
    return null;
  }
}

export async function writeTags(path, title, artist, album){
  if (!NATIVE || !path) return false;

  try {
    return !!(await invoke("write_tags", {
      path,
      title: title || "",
      artist: artist || "",
      album: album || ""
    }));
  } catch (e){
    console.warn("[tags] write failed:", e);
    return false;
  }
}

export async function writeCover(path, src){
  if (!NATIVE || !path || !src) return false;

  try {
    return !!(await invoke("write_cover", { path, src }));
  } catch (e){
    console.warn("[cover] write failed:", e);
    return false;
  }
}

export async function removeCover(path){
  if (!NATIVE || !path) return false;

  try {
    return !!(await invoke("remove_cover", { path }));
  } catch (e){
    console.warn("[cover] remove failed:", e);
    return false;
  }
}

export async function imageData(path){
  if (!NATIVE || !path) return null;

  try {
    return await invoke("image_data", { path });
  } catch (e){
    return null;
  }
}

export async function pickCover(){
  if (NATIVE){
    const p = await invoke("pick_image");
    if (!p) return null;

    const data = await invoke("image_data", { path: p });
    return data ? { data, path: p } : null;
  }

  return new Promise(resolve => {
    const input = $("#coverInput");

    const done = () => {
      const f = input.files && input.files[0];

      input.value = "";
      input.removeEventListener("change", done);
      input.removeEventListener("cancel", cancel);

      if (!f || f.size > 16 * 1024 * 1024) return resolve(null);

      const fr = new FileReader();

      fr.onload = () => resolve({ data: fr.result, path: f.name });
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(f);
    };

    const cancel = () => {
      input.value = "";
      done();
    };

    input.addEventListener("cancel", cancel, { once: true });
    input.addEventListener("change", done);
    input.click();
  });
}

let proxyBase = null;

async function proxyRoot(){
  if (!NATIVE) return "";
  if (filePort) return "http://127.0.0.1:" + filePort;

    if (proxyBase === null){
      try {
        proxyBase = await invoke("proxy_port");
      } catch (e){
        proxyBase = 0;
      }
    }

    return proxyBase ? "http://127.0.0.1:" + proxyBase : "";
}

export function proxyUrlSync(url){
  if (!NATIVE || !url || !filePort) return "";

  return "http://127.0.0.1:" + filePort +
  "/?u=" + encodeURIComponent(url);
}

export async function proxyUrl(url){
  if (!url) return "";

  const root = await proxyRoot();
  return root ? root + "/?u=" + encodeURIComponent(url) : "";
}

const PX_PARTS = /^(https?):\/\/([^\/?#]+)([^?#]*)(\?[^#]*)?/i;

export function pxUrlSync(url){
  if (!NATIVE || !url || !filePort) return "";

  const m = PX_PARTS.exec(url);
  if (!m) return "";

  return "http://127.0.0.1:" + filePort +
  "/px/" + m[1].toLowerCase() +
  "/" + m[2] + (m[3] || "/") + (m[4] || "");
}

export const NATIVE_AUDIO = [
  "mp3", "m4a", "aac", "flac", "wav", "ogg", "oga", "opus"
];

export const NATIVE_VIDEO = [
  "mp4", "m4v", "webm", "mov", "mkv"
];

export function nativeOk(t){
  if (!t || !t.path) return true;

  const e = extOf(t.path);

  return t.kind === "video"
  ? NATIVE_VIDEO.includes(e)
  : NATIVE_AUDIO.includes(e);
}

export function decUrl(path, start, dur){
  if (!NATIVE || !path || !filePort) return "";

  return "http://127.0.0.1:" + filePort +
  "/dec?src=" + encodeURIComponent(path) +
  "&t=" + Math.max(0, Number(start) || 0).toFixed(3) +
  "&d=" + Math.max(0, Number(dur) || 0).toFixed(3);
}

export async function decProbe(path){
  if (!NATIVE || !path) return null;

  try {
    const r = await invoke("dec_probe", { path });
    return (r && r.ok) ? r : null;
  } catch (e){
    return null;
  }
}

export const LEVEL_VERSION = 2;

export async function trackLevel(path){
  if (!NATIVE || !path) return null;
  try { return await invoke("track_level", { path }); }
  catch (_) { return null; }
}

export async function wavePeaks(path, buckets, dur){
  if (!NATIVE || !path) return [];

  try {
    const r = await invoke("wave_peaks", {
      path,
      buckets: buckets || 800,
      dur: Number(dur) || 0
    });

    return Array.isArray(r) ? r : [];
  } catch (e){
    return [];
  }
}

export async function pickM3u(){
  if (!NATIVE) return null;

  try {
    return await invoke("pick_m3u");
  } catch (e){
    return null;
  }
}

export async function readM3u(path){
  if (!NATIVE || !path) return [];

  try {
    const result = await invoke("read_m3u", { path });

    if (result?.truncated){
      window.alert(
        "The playlist reached the 10,000-channel safety limit. " +
        "Import smaller playlists to include the remaining channels."
      );
    }

    const channels = Array.isArray(result) ? result : result?.channels;
    return Array.isArray(channels) ? channels : [];
  } catch (e){
    return [];
  }
}

export async function fetchLyrics(path){
  if (!NATIVE || !path) return null;

  try {
    return await invoke("read_lyrics", { path });
  } catch (e){
    console.warn("[lyrics]", e);
    return null;
  }
}

const LS_KEY = "kennedy-hx900-state";
const LS_RADIO = "kennedy-hx900-radio";

export async function loadRadioConfig(){
  try {
    if (NATIVE) return await invoke("load_radio_config");

    const raw = localStorage.getItem(LS_RADIO);
    return raw ? JSON.parse(raw) : null;
  } catch (e){
    return null;
  }
}

export async function saveRadioConfig(config){
  try {
    if (NATIVE) return await invoke("save_radio_config", { config });
    localStorage.setItem(LS_RADIO, JSON.stringify(config));
  } catch (e){
    console.warn("[radio] config write failed:", e);
  }
}

export async function probeStream(url){
  if (!NATIVE || !url) return null;

  try {
    return await invoke("probe_stream", { url });
  } catch (e){
    return null;
  }
}

export async function streamInfo(url){
  if (!NATIVE || !url) return null;

  try {
    const r = await invoke("stream_info", { url });
    return (r && r.ok) ? r : null;
  } catch (e){
    return null;
  }
}

const LS_CACHE = "kennedy-hx900-radio-cache";

export async function loadRadioCache(){
  try {
    if (NATIVE) return await invoke("load_radio_cache");

    const raw = localStorage.getItem(LS_CACHE);
    return raw ? JSON.parse(raw) : null;
  } catch (e){
    return null;
  }
}

export async function saveRadioCache(cache){
  try {
    if (NATIVE) return await invoke("save_radio_cache", { cache });
    localStorage.setItem(LS_CACHE, JSON.stringify(cache));
  } catch (e){
    console.warn("[radio] cache write failed:", e);
  }
}

export async function loadState(){
  if (NATIVE){
    const value = await invoke("load_state");

    if (
      value !== null &&
      (typeof value !== "object" || Array.isArray(value))
    ){
      throw new Error(
        "Saved settings are invalid. The original file has been retained."
      );
    }

    return value;
  }

  const raw = localStorage.getItem(LS_KEY);
  return raw ? JSON.parse(raw) : null;
}

export async function stateRecovery(){
  if (!NATIVE) return null;

  try {
    const path = await invoke("state_recovery");
    return typeof path === "string" && path ? path : null;
  } catch (e){
    return null;
  }
}

export async function saveState(state){
  try {
    if (NATIVE) return await invoke("save_state", { state });

    localStorage.setItem(LS_KEY, JSON.stringify(state));
    return true;
  } catch (e){
    console.warn("[state] write failed:", e);
    return false;
  }
}

export async function winShow(){
  if (!NATIVE) return false;

  try {
    await invoke("win_show");
    return true;
  } catch (e){
    return false;
  }
}

export async function winMinimize(){
  if (!NATIVE) return false;

  try {
    await invoke("win_minimize");
    return true;
  } catch (e){
    return false;
  }
}

export async function winClose(){
  if (!NATIVE) return false;

  try {
    await invoke("win_close");
    return true;
  } catch (e){
    return false;
  }
}

export async function winFullscreen(on){
  if (!NATIVE) return false;

  try {
    return !!(await invoke("win_fullscreen", { on: !!on }));
  } catch (e){
    console.warn("[fullscreen]", e);
    return false;
  }
}

export async function winResizeEdges(){
  if (!NATIVE) return [];

  try {
    const edges = await invoke("win_resize_edges");
    return Array.isArray(edges) ? edges : [];
  } catch (e){
    return [];
  }
}

export function winResize(edge, dx, dy, start){
  return invoke("win_resize", start ? { start: true } : { edge, dx, dy });
}

export async function winMini(on, width, height, inset){
  if (!NATIVE) return false;

  try {
    await invoke("win_mini", { on: !!on, width, height, inset });
    return true;
  } catch (e){
    console.warn("[mini]", e);
    return false;
  }
}

export async function openExternal(url){
  if (!NATIVE){
    window.open(url, "_blank", "noopener");
    return;
  }

  try {
    await invoke("open_external", { url });
  } catch (e){
    console.warn("[link]", e);
  }
}

const ALIAS = {
  shuffle: ["shuffle"],
  repeat: ["repeat"],
  prev: ["skip-back"],
  rew: ["rewind"],
  play: ["play"],
  pause: ["pause"],
  ff: ["fast-forward"],
  next: ["skip-forward"],
  lyrics: ["mic-vocal", "mic-2", "mic"],
  stop: ["square"],
  eq: ["sliders-vertical", "sliders", "sliders-horizontal"],
  tv: ["tv-minimal", "tv"],
  radio: ["radio", "radio-tower", "antenna"],
  "list-video": ["list-video", "tv-minimal", "list"],
  plus: ["plus"],
  globe: ["globe", "earth", "map"],
  pin: ["map-pin", "pin", "navigation"],
  star: ["star"],
  tag: ["tag", "hash", "tags"],
  video: ["video", "film", "monitor-play"],
  settings: ["settings", "settings-2", "sliders-horizontal"],
  heart: ["heart"],
  "file-music": ["music-2", "music-4", "music"],
  "folder-plus": ["plus"],
  "folder-x": ["folder-x", "folder-minus", "folder-closed"],
  search: ["search"],
  "chevron-left": ["chevron-left"],
  "chevron-right": ["chevron-right"],
  pencil: ["pencil", "pen-line", "edit-3"],
  image: ["image"],
  "image-off": ["image-off", "image-minus"],
  x: ["x"],
  "trash-2": ["trash-2", "trash"],
  "maximize-2": ["maximize-2", "maximize"]
};

const CACHE = new Map();

let host = null;
let warned = false;

const L = () =>
typeof window !== "undefined" ? window.lucide : null;

const pascal = n => n
.split(/[-_]/)
.map(w => w.charAt(0).toUpperCase() + w.slice(1))
.join("");

function ensureHost(){
  if (host) return host;

  host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");

  host.style.cssText =
  "position:absolute;left:-9999px;top:0;width:0;height:0;overflow:hidden";

  document.body.appendChild(host);
  return host;
}

function build(name){
  const lib = L();
  if (!lib) return null;

  try {
    if (typeof lib.createElement === "function" && lib.icons){
      const node = lib.icons[pascal(name)];

      if (node){
        const svg = lib.createElement(node);

        if (svg && svg.tagName){
          svg.classList.add("lucide");
          return svg;
        }
      }
    }
  } catch (e){}

  const h = ensureHost();
  h.innerHTML = '<i data-lucide="' + name + '"></i>';

  const tries = [];

  if (lib.icons){
    tries.push({ icons: lib.icons, nameAttr: "data-lucide" });
  }

  tries.push({ nameAttr: "data-lucide" });
  tries.push(null);

  for (const opt of tries){
    try {
      opt ? lib.createIcons(opt) : lib.createIcons();

      const svg = h.querySelector("svg");

      if (svg){
        svg.remove();
        svg.classList.add("lucide");
        h.innerHTML = "";
        return svg;
      }
    } catch (e){}
  }

  h.innerHTML = "";
  return null;
}

function template(name){
  if (CACHE.has(name)) return CACHE.get(name);

  const names = ALIAS[name] || [name];
  let svg = null;

  for (const n of names){
    svg = build(n);
    if (svg) break;
  }

  if (!svg && !warned && !L()){
    warned = true;

    console.warn(
      "[icons] lucide not found. Place the file at src/vendor/lucide.min.js — " +
      "the app keeps working without icons."
    );
  } else if (!svg){
    console.warn("[icons] missing: " + names.join(" / "));
  }

  CACHE.set(name, svg);
  return svg;
}

export function iconSvg(name){
  const t = template(name);
  return t ? t.cloneNode(true) : null;
}

export function setIcon(el, name){
  if (!el) return null;

  const old = el.querySelector(":scope > svg");
  const svg = iconSvg(name);

  if (!svg){
    if (old) old.remove();
    return null;
  }

  svg.setAttribute("aria-hidden", "true");

  if (old){
    old.replaceWith(svg);
  } else {
    el.prepend(svg);
  }

  el.dataset.icon = name;
  return svg;
}

export function mountIcons(root = document){
  const els = root.querySelectorAll("[data-icon]");

  els.forEach(el => {
    if (el.querySelector(":scope > svg")) return;

    const name = el.dataset.icon;
    if (name) setIcon(el, name);
  });
}

export function whenReady(fn){
  if (L()) return fn();
  requestAnimationFrame(() => fn());
}
