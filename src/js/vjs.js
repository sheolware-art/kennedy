import { S, VOL_MIN_DB, VOL_MID_DB, VOL_BOOST_DB, emit, pxUrlSync, volAmp, winFullscreen } from "./core.js";

export const ready = () => typeof window.videojs === "function";

export const HLS  = /\.m3u8(\?|$)/i;
export const DASH = /\.mpd(\?|$)/i;

const players = new Map();
const fatals  = new Map();

let hookOn = false;
let pxOn   = false;
let pxBase = "";

export function mimeFor(url){
  if (HLS.test(url))  return "application/x-mpegURL";
  if (DASH.test(url)) return "application/dash+xml";
  return "";
}

const PX_BASE = /^(https?:\/\/127\.0\.0\.1:\d+\/px\/[a-z]+\/[^\/?#]+)/i;
const LOCAL   = /^https?:\/\/127\.0\.0\.1:\d+(\/[^\s]*)?$/;
const OWN     = /^\/(px\/|file\?|dec\?|cover\?|\?u=)/;

function rewrite(uri){
  if (!pxOn || !uri) return uri;

  const local = LOCAL.exec(uri);
  if (local){
    const path = local[1] || "/";
    if (OWN.test(path)) return uri;

    return pxBase ? pxBase + path : uri;
  }

  if (/^https?:\/\//i.test(uri)) return pxUrlSync(uri) || uri;
  return uri;
}

function installHook(){
  if (hookOn || !ready()) return;
  const vhs = window.videojs.Vhs || window.videojs.Hls;
  if (!vhs || !vhs.xhr) return;

  const hook = o => { if (o && o.uri) o.uri = rewrite(o.uri); return o; };

  if (typeof vhs.xhr.onRequest === "function") vhs.xhr.onRequest(hook);
  else vhs.xhr.beforeRequest = hook;

  hookOn = true;
}

let fsRegistered = false;
let fsState = null;

export function isFullscreen(){
  return !!fsState;
}

export async function fullscreen(m, ac){
  const p = m ? players.get(m) : null;
  if (!p) return false;

  const box = p.el();
  if (!box) return false;

  if (ac && !fsState){
    const holder = box.parentNode;
    if (!holder) return false;
    const anchor = document.createComment("vjs-anchor");
    holder.insertBefore(anchor, box);
    document.body.appendChild(box);
    box.classList.add("vjs-fs");
    document.documentElement.classList.add("fs-mode");
    fsState = { box, anchor, player: p };
    p.addClass("vjs-fullscreen");
    await winFullscreen(true);
    return true;
  }

  if (!ac && fsState){
    const { box: k, anchor, player } = fsState;
    k.classList.remove("vjs-fs");
    document.documentElement.classList.remove("fs-mode");
    if (anchor.parentNode) anchor.parentNode.insertBefore(k, anchor);
    anchor.remove();
    player.removeClass("vjs-fullscreen");
    fsState = null;
    await winFullscreen(false);
    return true;
  }

  return false;
}

function registerFsButton(){
  if (fsRegistered || !ready()) return false;
  const V = window.videojs;
  const Button = V.getComponent("Button");

  class FullscreenButton extends Button {
    constructor(player, options){
      super(player, options);
      this.controlText("Fullscreen");
    }
    buildCSSClass(){
      return "vjs-fs-toggle " + super.buildCSSClass();
    }
    handleClick(){
      fullscreen(this.options_.media, !isFullscreen());
    }
  }

  V.registerComponent("FullscreenButton", FullscreenButton);
  fsRegistered = true;
  return true;
}

if (typeof document !== "undefined"){
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && fsState) fullscreen(fsState.box.querySelector("video"), false);
  });
}

export function prepare(m, opts){
  if (!ready() || !m) return null;

  const eski = players.get(m);
  if (eski && !eski.isDisposed()) return eski;

  installHook();

  const withControls = !!(opts && opts.controls);
  const oldId = m.id;
  let p;
  try {
    p = window.videojs(m, {
      controls         : withControls,
      autoplay         : false,
      preload          : "auto",
      bigPlayButton    : false,
      loadingSpinner   : withControls,
      errorDisplay     : false,
      textTrackSettings: false,
      inactivityTimeout: withControls ? 2000 : 0,
      userActions: {
        doubleClick: withControls ? () => fullscreen(m, !isFullscreen()) : false
      },
      children         : withControls
        ? ["mediaLoader", "textTrackDisplay", "controlBar"]
        : ["mediaLoader"],
      controlBar: {
        volumePanel: { inline: true },
        children: [
          "playToggle",
          "volumePanel",
          "currentTimeDisplay",
          "progressControl",
          "durationDisplay",
          "audioTrackButton",
          "subsCapsButton",
          "pictureInPictureToggle"
        ]
      },
      html5: {
        vhs: {
          overrideNative    : true,
          maxPlaylistRetries: 3,
          llhls             : true
        },
        nativeAudioTracks: withControls,
        nativeTextTracks: false,
        nativeVideoTracks: false
      }
    });
  } catch (e){
    console.warn("[vjs] player setup failed:", e);
    return null;
  }

  const box = p.el();
  if (box){
    box.classList.add("video-js");
    if (oldId){
      box.id = oldId + "Stage";
      m.id    = oldId;
    }
  }

  p.on("error", () => {
    const f = fatals.get(m);
    if (!f) return;
    const e = p.error();
    console.warn("[vjs] error:", (e && e.code) || "?", (e && e.message) || "");
    f(e);
  });

  if (withControls){
    p.on("volumechange", () => {
      const volume = p.volume();
      if (!Number.isFinite(volume) || Math.abs(volume - Math.min(1, volAmp(S.volume))) < .00001) return;
      const db = volume > 0 ? 20 * Math.log10(volume) : VOL_MIN_DB;
      S.volume = volume <= 0 ? 0 : Math.max(.005001, Math.min(1, db <= VOL_MID_DB
        ? (db - VOL_MIN_DB) / (2 * (VOL_MID_DB - VOL_MIN_DB))
        : .5 + (db - VOL_MID_DB) / (2 * (VOL_BOOST_DB - VOL_MID_DB))));
      emit("volume:changed");
    });
  }

  if (withControls && registerFsButton()){
    p.ready(() => {
      try {
        const cb = p.getChild("controlBar");
        if (cb && !cb.getChild("FullscreenButton")) cb.addChild("FullscreenButton", { media: m });
      } catch (e){
        console.warn("[vjs] could not add the fullscreen button:", e);
      }
    });
  }

  players.set(m, p);
  return p;
}

export function load(m, url, opts){
  const o = opts || {};
  const p = prepare(m, { controls: m.tagName === "VIDEO" });
  if (!p || !url) return false;

  let src = url;
  pxOn = false;
  pxBase = "";

  if (o.proxy){
    const px = pxUrlSync(url);
    if (px){
      src = px;
      const b = PX_BASE.exec(px);
      pxBase = b ? b[1] : "";
      pxOn = true;
    }
  }

  fatals.set(m, o.onFatal || null);

  const mime = o.type || mimeFor(url);
  try {
    const tech = techOf(p);
    if (m.tagName === "VIDEO" && m.audioTracks && !HLS.test(url) && !DASH.test(url)
        && typeof tech?.overrideNativeAudioTracks === "function"){
      tech.overrideNativeAudioTracks(false);
    }
    p.error(null);
    p.src(mime ? { src: src, type: mime } : { src: src });
    p.ready(() => {
      if (o.autoplay === false){
        p.pause();
        return;
      }

      const r = p.play();
      if (r && r.catch) r.catch(() => {});
    });
  } catch (e){
    console.warn("[vjs] could not set source:", e);
    fatals.set(m, null);
    return false;
  }
  return true;
}

function techOf(p){
  try { return p.tech({ IWillNotUseThisInPlugins: true }); }
  catch (_){ return null; }
}

export function drop(){
  players.forEach((p, m) => {
    fatals.set(m, null);
    try { p.pause(); } catch (_){}

    const tech = techOf(p);
    if (tech && typeof tech.disposeSourceHandler === "function"){
      try { tech.disposeSourceHandler(); } catch (_){}
    }

    try { m.removeAttribute("src"); m.querySelectorAll("source").forEach(source=>source.remove()); m.load(); } catch (_){}
    try { p.error(null); } catch (_){}
  });
  pxOn = false;
  pxBase = "";
}
