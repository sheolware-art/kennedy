import { retainTrackData } from "./resources.js";
import { frames, powerOff, replay, sound } from "./fx.js";
import { webUrl } from "./net.js";
import { $, $$, ACCENTS, applyAccent, langOf, upper, BANDS_EQ, EQ_RANGE_DB, NATIVE, PRESETS, S, clamp, coverUrl, embeddedCover, emit, imageData, on, openExternal, pickCover, removeCover, setIcon, track, volDb, winClose, winMini, winMinimize, winResize, winResizeEdges, writeCover, writeTags } from "./core.js";
import { applyEq, nextMeter, setMeter, applyVolume, buildWave, dspBypassed, knownDuration, loadDeferred, seekBy, seekTo, setBandDb, setBlend, setLevelMode, setPlay, setSleep, sleepLeft, stop, stopStream, toggle, liveElement, videoElement } from "./audio.js";
import { addChannels, channelSource, chRows, clearChannels, countInSource, removeChannel, removeChannelSource, selectChannel, filterChannels, applyFilter, buildFolders, clearList, countInFolder, haltChannels, haltRadio, removeFolder, removeRow, resumeLast, rememberVideoState, resumeLastVideo, rows, select, step, stepChannel, stepStation, syncMode } from "./list.js";

export function playUiSound(kind = "button"){
  sound(kind);
}

export function makeFader(slot, cap, fill, onSet, start = .5){
  let p = start;
  const capH = () => cap.offsetHeight || 50;

  function set(x, quiet){
    p = clamp(x);
    const H = slot.clientHeight, c = capH(), h = H - c - 6;
    cap.style.top = (h - p * h + 3) + "px";
    if (fill) fill.style.height = (p * h + (H - h - c / 2 - 12)) + "px";
    if (onSet && !quiet) onSet(p);
    return p;
  }

  const refresh = () => set(p, true);

  const from = e => {
    const r = slot.getBoundingClientRect(), c = capH();
    set(1 - (e.clientY - r.top - c / 2 - 3) / (r.height - c - 6));
  };

  let down = false;
  const grab = on => { down = on; slot.classList.toggle("dragging", on); };

  slot.addEventListener("pointerdown", e => {
    grab(true);
    try { slot.setPointerCapture(e.pointerId); } catch (_){}
    from(e);
  });
  slot.addEventListener("pointermove", e => { if (down) from(e); });
  slot.addEventListener("pointerup",     () => grab(false));
  slot.addEventListener("pointercancel", () => grab(false));
  slot.addEventListener("wheel", e => {
    e.preventDefault();
    set(p - Math.sign(e.deltaY) * .025);
  }, { passive: false });

  cap.addEventListener("keydown", e => {
    if (e.key === "ArrowUp"  ){ e.preventDefault(); set(p + (e.shiftKey ? .01 : .04)); }
    if (e.key === "ArrowDown"){ e.preventDefault(); set(p - (e.shiftKey ? .01 : .04)); }
    if (e.key === "Home"     ){ e.preventDefault(); set(1); }
    if (e.key === "End"      ){ e.preventDefault(); set(0); }
  });

  requestAnimationFrame(() => set(p, true));

  if (window.ResizeObserver) new ResizeObserver(refresh).observe(slot);
  else addEventListener("resize", refresh);

  return { set, refresh, get: () => p };
}

export function ruler(el, opts = {}){
  const n = opts.count || 11, mid = opts.mid;
  let g = "";
  for (let i = 0; i < n; i++){
    const m = (mid && i === (n - 1) / 2) ? " m" : "";
    const top = (i * (100 / (n - 1))) + "%";
    g += '<i class="' + m.trim() + '" style="top:' + top + '"></i>' +
         '<i class="r' + m + '" style="top:' + top + '"></i>';
  }
  el.innerHTML = g;
}

let volF = null, briF = null;
const eqF = [];
let applying = false;

export function initMixer(){

  ruler($("#vgr"));
  const volRead = $("#volRead");
  const paintVolRead = () => {
    const db = volDb(S.volume);
    const capped = dspBypassed() && db > 0;
    volRead.textContent = (db === -Infinity ? "-∞" : (capped ? 0 : db).toFixed(1)) + " dB";
    if (capped) volRead.title = "This source cannot be boosted above 0 dB";
    else { volRead.removeAttribute("title"); delete volRead.dataset.tip; }
  };
  volF = makeFader($("#volSlot"), $("#volCap"), $("#volFill"), p => {
    S.volume = p;
    paintVolRead();
    const video = videoElement();
    if (video && p > .005) video.muted = false;
    applyVolume();
    emit("state:dirty");
  }, S.volume);

  on("volume:changed", () => {
    volF.set(S.volume, true);
    paintVolRead();
    applyVolume();
    emit("state:dirty");
  });

  on("dsp:changed", paintVolRead);

  ruler($("#bgr"));
  const briRead = $("#briRead");
  const briCap = $("#briCap");
  const briLabel = document.querySelector("#vidBay .silk");
  if (briLabel){
    briLabel.removeAttribute("data-i18n");
    briLabel.textContent = "SAT";
  }
  if (briCap) briCap.setAttribute("aria-label", "Video saturation");

  briRead.textContent = "RST";
  briRead.style.fontSize = "10px";
  briRead.tabIndex = 0;
  briRead.setAttribute("role", "button");
  briRead.setAttribute("aria-label", "Reset video saturation");
  briRead.title = "Reset saturation to 100%";
  briRead.style.cursor = "pointer";
  briRead.style.userSelect = "none";

  let saturation = S.bright * 2;
  const paintReset = () => {
    const normal = Math.abs(saturation - 1) < .001;
    briRead.style.color = normal ? "" : "var(--amber)";
    briRead.style.opacity = normal ? ".55" : "1";
  };
  const applySaturation = () => {
    const filter =
    saturation === 1 ? "" : "saturate(" + saturation.toFixed(2) + ")";
    document.querySelectorAll("#screen video").forEach(media => {
      media.style.filter = filter;
    });
  };

  const screen = $("#screen");
  if (screen && window.MutationObserver){
    new MutationObserver(applySaturation).observe(screen, {
      childList: true,
      subtree: true
    });
  }

  briF = makeFader($("#briSlot"), $("#briCap"), $("#briFill"), p => {
    S.bright = p;
    saturation = p * 2;
    paintReset();
    applySaturation();
    emit("state:dirty");
  }, S.bright);

  const resetSaturation = () => briF && briF.set(.5);
  briRead.addEventListener("click", resetSaturation);
  briRead.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " "){
      e.preventDefault();
      resetSaturation();
    }
  });
  paintReset();

  const wrap = $("#faders");
  BANDS_EQ.forEach((band, i) => {
    const el = document.createElement("div");
    el.className = "fader";
    el.innerHTML =
      '<div class="fslot"><div class="rail"></div><div class="gr"></div><div class="ffill"></div>' +
      '<div class="fcap" tabindex="0" role="slider" aria-label="' + band + '"><span class="line"></span></div></div>' +
      '<span class="fval">0.0</span><span class="silk">' + band + '</span>';
    wrap.appendChild(el);
    ruler(el.querySelector(".gr"), { mid: true });

    const val = el.querySelector(".fval");
    eqF[i] = makeFader(el.querySelector(".fslot"), el.querySelector(".fcap"),
      el.querySelector(".ffill"), p => {
        S.eq[i] = p;
        const db = (p - .5) * EQ_RANGE_DB;
        val.textContent = (db > 0 ? "+" : "") + db.toFixed(1);
        val.style.color = Math.abs(db) < .6 ? "#a4a6a9" : "var(--amber)";
        setBandDb(i, db);
        if (!applying) markCustom();
        emit("state:dirty");
      }, S.eq[i]);
  });

  $$("#presets .pb").forEach(btn => {
    btn.onclick = () => { sound("select"); applyPreset(btn.dataset.preset); };
  });
  selectPresetButton(S.preset);
}

function markCustom(){
  if (S.preset === "CUSTOM") return;
  S.preset = "CUSTOM";
  $$("#presets .pb").forEach(b => b.classList.remove("sel"));
}

function selectPresetButton(name){
  $$("#presets .pb").forEach(b => b.classList.toggle("sel", b.dataset.preset === name));
}

export function applyPreset(name){
  const vals = PRESETS[name];
  if (!vals) return;
  applying = true;
  vals.forEach((v, i) => eqF[i] && eqF[i].set(v));
  applying = false;
  S.preset = name;
  selectPresetButton(name);
  emit("state:dirty");
}

export function restoreMixer(){
  if (volF) volF.set(S.volume);
  if (briF) briF.set(S.bright);
  applying = true;
  S.eq.forEach((v, i) => eqF[i] && eqF[i].set(v));
  applying = false;
  selectPresetButton(S.preset);
  applyEq(S.eq);
  applyVolume();
}

on("layout:changed", () => {
  requestAnimationFrame(() => {
    if (volF) volF.refresh();
    if (briF) briF.refresh();
    eqF.forEach(f => f && f.refresh());
  });
});

let artwin, albumTxt, fmtTxt, mbT;
let liveBase = null, liveKey = "";
let coverTok = 0;
let cancelCoverProbe = () => {};
let extCover = null, extNow = null;

export function initDisplay(){
  artwin   = document.querySelector(".artwin");
  albumTxt = $("#albumTxt");
  fmtTxt   = $("#fmtTxt");
  mbT      = $("#mbT");

  on("track:changed", () => {
    if (S.rdList || S.tvList) return;
    cancelCoverProbe();
    extCover = null; extNow = null;
    setLive(false);
    refresh();
  });
  on("now:set", info => {
    const k = (info && info.name) || "";
    if (k !== liveKey){ liveKey = k; liveBase = null; }
    extNow = info; setLive(true); refresh(); paintMini();
  });
  on("now:clear", () => {
    cancelCoverProbe();
    extNow = null; extCover = null; liveBase = null; liveKey = "";
    setLive(S.rdList || S.tvList);
    resetLiveBadge();
    refresh(); paintMini();
  });
  on("cover:set", url => {
    cancelCoverProbe(); const my=++coverTok; url=webUrl(url);
    extCover=null; applyCover(); paintMini(); if(!url)return;
    const probe=new Image(); let done=false;
    const finish=ok=>{
      if(done)return;done=true;clearTimeout(timer);probe.onload=probe.onerror=null;probe.src="";
      if(my===coverTok){ extCover=ok?url:null;applyCover();paintMini(); }
    };
    const timer=setTimeout(()=>finish(false),10000);
    cancelCoverProbe=()=>{++coverTok;finish(false);cancelCoverProbe=()=>{};};
    probe.onload=()=>finish(probe.naturalWidth>0);probe.onerror=()=>finish(false);probe.src=url;
  });
  on("media:meta",    refresh);
  on("play:changed",  p => {
    document.body.classList.toggle("playing", p);
  });
  on("list:changed",  () => { if (!S.tracks.length) refresh(); });
  document.body.classList.toggle("playing", S.playing);
  }


const short = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);

function roll(wrap, inner){
  if (!wrap || !inner) return;
  const over = inner.scrollWidth - wrap.clientWidth;
  if (over > 4){
    wrap.style.setProperty("--mshift", over + "px");
    wrap.style.setProperty("--mdur", Math.min(28, 6 + over / 14).toFixed(1) + "s");
    wrap.classList.add("roll");
  } else {
    wrap.classList.remove("roll");
    wrap.style.removeProperty("--mshift");
  }
}

let fitMetaPending = false;
function fitMeta(){
  if (fitMetaPending) return;
  fitMetaPending = true;
  requestAnimationFrame(() => {
    fitMetaPending = false;
    roll($("#nameWrap"), albumTxt);
  });
}

function resetLiveBadge(){
  const w = $("#nameWrap");
  if (w) w.classList.remove("roll");
}

function setLive(on){
  const bar = document.querySelector(".seekbar");
  if (bar) bar.classList.toggle("live", !!on);
  document.body.classList.toggle("live", !!on);

  const aw = document.querySelector(".artwin");
  if (aw) aw.classList.toggle("rd", !!on);
}

export function refresh(){
  if (extNow){
    const head = [extNow.freq, extNow.name].filter(Boolean).map(upper).join(" · ");
    albumTxt.textContent = head;
    fmtTxt.textContent   = extNow.fmt || "STREAM";
    if (mbT) mbT.textContent = head;
    fitMeta();
    applyCover();
    return;
  }
  const t = S.rdList || S.tvList ? null : track();
  if (!t){
    albumTxt.textContent = "—";
    fmtTxt.textContent   = "—";
    if (mbT) mbT.textContent = "—";
    clearCover();
    return;
  }

  const meta = (t.kind === "video"
  ? [t.title]
  : [t.artist, t.title, t.album]
  )
  .map(x => String(x || "").trim())
  .filter(x =>
  x &&
  x !== "—" &&
  x.toUpperCase() !== "LOCAL FILE"
  );
  albumTxt.textContent = meta.map(upper).join(" · ") || "—";
  fmtTxt.textContent   = t.failed ? "UNPLAYABLE" : (t.fmt || (t.kind === "video" ? "VIDEO" : "—"));
  if (mbT) mbT.textContent = upper(t.title);
  fitMeta();
  applyCover();
}

function coverTargets(){
  return [artwin, document.getElementById("miniArt")].filter(Boolean);
}

function setCoverVar(url){
  coverTargets().forEach(el => el.style.setProperty("--cover", url));
}

function markCover(on){
  coverTargets().forEach(el => el.classList.toggle("hascover", on));
}

function markCoverWait(on){
  coverTargets().forEach(el => el.classList.toggle("coverwait", on));
}

function clearCover(){
  setCoverVar("none");
  markCover(false);
  markCoverWait(false);
}

export function applyCover(){
  if (extCover){
    const url = 'url("' + String(extCover).replace(/"/g, '\\"') + '")';
    setCoverVar(url);
    markCover(true);
    return;
  }
  if (extNow) return clearCover();

  const t = track();
  if (!t) return clearCover();

  if (t.cover){
    const url = 'url("' + String(t.cover).replace(/"/g, '\\"') + '")';
    setCoverVar(url);
    markCover(true);
    return;
  }
  clearCover();

  if (t.path && !t.coverTried){
    t.coverTried = true;
    t.coverLoading = true;

    const job = t.coverPath
      ? imageData(t.coverPath).then(d => {
          if (d) return d;
          console.info("[cover] saved image missing, falling back to embedded: " + t.coverPath);
          t.coverPath = null;
          emit("state:dirty");
          return embeddedCover(t.path);
        })
      : embeddedCover(t.path);

    job.then(data => {
      if (!data){
        if (track() !== t) t.coverTried = false;
        else console.info("[cover] none: " + t.path);
        return;
      }
      if(track()!==t){t.coverTried=false;return;}
      retainTrackData(t,"cover",data);
      if (track() === t) applyCover();
    }).catch(() => {}).finally(() => {
      t.coverLoading = false;
      if (track() === t) markCoverWait(false);
    });
  }
  if (t.coverLoading) markCoverWait(true);
}

let btnPlay, lblP, eqstack, eqbay, lyrBay, videoBay, anmain, vidBay;

export function initTransport(){
  btnPlay  = $("#btnPlay");
  lblP     = $("#lblP");
  eqstack  = document.querySelector(".eqstack");
  eqbay    = document.querySelector(".eqbay");
  lyrBay   = $("#lyrBay");
  videoBay = $("#videoBay");
  anmain   = document.querySelector(".anmain");
  vidBay   = $("#vidBay");

  btnPlay.onclick = () => {
    playPauseFx(btnPlay);
    toggle();
  };
  on("play:changed", paintPlay);
  paintPlay(S.playing);

  $$(".cap[data-k]").forEach(b => { b.onclick = () => handle(b.dataset.k, b); });
  buildCfg();
  addEventListener("pointerdown", e => {
    if (!e.target.closest("#cfgPop") && !e.target.closest('.cap[data-k="cfg"]')) closeCfg();
  }, true);
  addEventListener("keydown", e => { if (e.key === "Escape") closeCfg(); });

  wireHoldSeek();
  wireKeyboard();

  S.tv = false;
  S.tvList = false;
  S.rdList = false;

  S.eqCollapsed = true;
  setEq(true, true);
  S.meter = "spec";
  setMeter("spec", true);
  setLyrics(S.lyricsMode, true);
  setTv(false, true, true);
  setMode("music", true);
  syncModeLamps();

  on("view:restore", view => {
    const v = view || {};
    setEq(!!v.eqCollapsed, true);
    setMeter(v.meter || "spec", true);
    setLyrics(!!v.lyrics, true);
    S.tv = !!v.tv;
    const changed = setTv(S.tv, true);
    setMode("music", true);
    syncModeLamps();
    if (!changed) emit("track:changed");
  });
}

function paintPlay(v){
  setIcon(btnPlay, v ? "pause" : "play");
  lblP.textContent = v ? "PAUSE" : "PLAY";
  btnPlay.classList.toggle("act", v);
}

let sleepChoice = "0";

function segment(id, current, choose){
  const box = $(id);
  if (!box) return () => {};
  const paint = () => $$("button", box).forEach(b => b.classList.toggle("sel", b.dataset.v === String(current())));
  $$("button", box).forEach(b => {
    b.onclick = () => { sound("select"); choose(b.dataset.v); paint(); };
  });
  paint();
  return paint;
}

function initPlaybackSettings(){
  segment("#cfgBlend", () => S.blend, v => { setBlend(v); emit("state:dirty"); });
  segment("#cfgLevel", () => S.level ? "on" : "off", v => { setLevelMode(v === "on"); emit("state:dirty"); });
  const paintSleep = segment("#cfgSleep", () => sleepChoice, v => { sleepChoice = v; setSleep(Number(v)); });

  const read = $("#sleepRead");
  const show = () => {
    const left = Math.ceil(sleepLeft());
    read.classList.toggle("on", left > 0);
    read.textContent = left > 0
      ? "SLEEP " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0") : "";
  };
  on("sleep:tick", show);
  on("sleep:changed", at => {
    if (!at) sleepChoice = "0";
    paintSleep();
    show();
  });
}

function buildCfg(){
  const row = $("#cfgRow");
  if (!row || row.children.length) return;
  initPlaybackSettings();
  Object.keys(ACCENTS).forEach(name => {
    const b = document.createElement("button");
    b.className = "swatch" + (S.accent === name ? " sel" : "");
    b.style.setProperty("--sw", ACCENTS[name].hex);
    b.title = name;
    b.innerHTML = "<i></i><span>" + name + "</span>";
    b.onclick = () => {
      sound("select");
      applyAccent(name);
      $$(".swatch").forEach(x => x.classList.toggle("sel", x === b));
      emit("state:dirty");
    };
    row.appendChild(b);
  });
}

function toggleCfg(btn){
  const pop = $("#cfgPop");
  const on = !pop.classList.contains("on");
  pop.classList.toggle("on", on);
  btn.classList.toggle("act", on);
  if (!on) return;
  const r = btn.getBoundingClientRect(), p = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - p.width / 2,
                                        innerWidth - p.width - 8)) + "px";
  pop.style.top  = Math.max(8, r.top - p.height - 12) + "px";
}

function closeCfg(){
  const pop = $("#cfgPop");
  if (!pop || !pop.classList.contains("on")) return;
  pop.classList.remove("on");
  const b = document.querySelector('.cap[data-k="cfg"]');
  if (b) b.classList.remove("act");
}

function stepAny(d){
  if (S.rdList) stepStation(d);
  else if (S.tvList) stepChannel(d);
  else step(d);
}

function syncModeLamps(){
  const tv2   = S.tvList;
  const radio = S.rdList;
  const video = S.tv && !tv2 && !radio;
  const music = !tv2 && !radio && !S.tv;

  const lyrButton = $("#btnLyr");
  if (lyrButton){
    lyrButton.style.display = video ? "none" : "";
  }

  const addFilesButton = $("#btnAddFiles");
  if (addFilesButton){
    const icon = video ? "video" : "file-music";

    if (addFilesButton.dataset.icon !== icon){
      setIcon(addFilesButton, icon);
    }

    addFilesButton.title = video
    ? "Add video files"
    : "Add music files";

    addFilesButton.setAttribute(
      "aria-label",
      video ? "Add video" : "Add music"
    );
  }

  markToggle("tv2",   tv2);
  markToggle("radio", radio);
  markToggle("tv",    video);
  markToggle("music", music);

  const listMode = !tv2 && !radio;
  markToggle("shf", listMode && S.shuffle);
  markToggle("rpt", listMode && S.repeat);
}

function markToggle(k, on){
  document.querySelectorAll('.cap[data-k="' + k + '"]')
    .forEach(b => b.classList.toggle("act", !!on));
}

function playPauseFx(key){
  if (S.playing) sound("pause");
  else { sound("play"); replay(key, "fx-pulse", 600); }
}

function pressFx(k){
  if (["music", "tv", "tv2", "radio", "meter"].includes(k)) return sound("mode");
  if (k === "shf") return sound(S.shuffle ? "toggleOn" : "toggleOff");
  if (k === "rpt") return sound(S.repeat ? "toggleOn" : "toggleOff");
  if (k === "next" || k === "prev") return sound(k);
  if (k === "stop") return sound("stop");
  if (k === "cfg") return sound($("#cfgPop").classList.contains("on") ? "popOpen" : "popClose");
  if (k === "lyr") return sound(S.lyricsMode ? "panelOpen" : "panelClose");
  if (k === "eq") return sound(!S.eqCollapsed && !S.lyricsMode ? "panelOpen" : "panelClose");
  sound("button");
}

function handle(k, b){
  try { runKey(k, b); }
  finally { pressFx(k); }
}

function runKey(k, b){
  switch (k){
    case "shf":  S.shuffle = !S.shuffle; syncModeLamps(); emit("state:dirty"); break;
    case "rpt":  S.repeat  = !S.repeat;  syncModeLamps(); emit("state:dirty"); break;
    case "prev": stepAny(-1); break;
    case "next": stepAny(1);  break;
    case "stop": stop(); break;
    case "rew":  if (!b._held) seekBy(-10); break;
    case "ff":   if (!b._held) seekBy(10);  break;
    case "lyr":
      if (S.lyricsMode) setLyrics(false);
      else { setLyrics(true); if (S.eqCollapsed) setEq(false); }
      break;

    case "eq":
      if (S.eqCollapsed){ setLyrics(false, true); setEq(false); }
      else if (S.lyricsMode) setLyrics(false);
      else setEq(true);
      break;
    case "tv": {
      const fromLive = S.tvList || S.rdList;

      if (fromLive){
        setMode("music", true);
        setTv(true, true);
        resumeLastVideo();
      } else if (S.tv){
        rememberVideoState();
        setTv(false);
      } else {
        setTv(true, true);
        resumeLastVideo();
      }

      break;
    }

    case "cfg":   toggleCfg(b); break;
    case "tv2":   setMode("tv"); break;
    case "radio": setMode("radio"); break;
    case "music": setMode("music"); break;
    case "meter": nextMeter(); break;
  }
}

export function setTv(on, quiet, skipSync){
  if (on && !quiet && (S.rdList || S.tvList)) setMode("music", true);

  if (S.tv !== !!on) setPlay(false);

  S.tv = !!on;
  videoBay.classList.toggle("on", S.tv);
  anmain.classList.toggle("off", S.tv);
  vidBay.classList.toggle("on", S.tv);

  syncModeLamps();

  if (S.tv) setEq(true, true);

  const changed = skipSync ? false : syncMode();

  emit("layout:changed");
  if (!quiet) emit("state:dirty");
  return changed;
}

export function setLyrics(on, quiet){
  S.lyricsMode = !!on;
  lyrBay.classList.toggle("on", S.lyricsMode);
  eqbay.classList.toggle("swapped", S.lyricsMode);
  markToggle("lyr", S.lyricsMode);

  emit("layout:changed");
  if (!quiet) emit("state:dirty");
}

export function setEq(collapsed, quiet){
  S.eqCollapsed = !!collapsed;
  eqstack.classList.toggle("collapsed", S.eqCollapsed);
  markToggle("eq", !S.eqCollapsed);
  emit("layout:changed");
  if (!quiet) emit("state:dirty");
}

function wireHoldSeek(){
  $$('.cap[data-k="rew"],.cap[data-k="ff"]').forEach(b => {
    const dir = b.dataset.k === "ff" ? 1 : -1;
    let hold = null, timer = null;
    const stop = () => {
      clearTimeout(hold); clearInterval(timer);
      hold = timer = null;
      b.classList.remove("in");
      setTimeout(() => { b._held = false; }, 0);
    };
    addEventListener("blur",stop);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
    b.addEventListener("pointerdown", () => {
      stop();
      hold = setTimeout(() => {
        b._held = true;
        b.classList.add("in");
        timer = setInterval(() => seekBy(dir * 4), 120);
      }, 380);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(ev => b.addEventListener(ev, stop));
  });
}

function wireKeyboard(){
  addEventListener("keydown", e => {
    if (e.defaultPrevented || e.target?.closest?.(".vjs-control-bar")) return;
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector(".mask.on, .ctx.on, #pick.on")) return;

    switch (e.code){
      case "Space":      e.preventDefault(); playPauseFx(btnPlay); toggle(); break;
      case "ArrowRight": e.preventDefault(); sound("button"); seekBy(10);  break;
      case "ArrowLeft":  e.preventDefault(); sound("button"); seekBy(-10); break;
      case "ArrowUp":    e.preventDefault(); sound("prev"); stepAny(-1);  break;
      case "ArrowDown":  e.preventDefault(); sound("next"); stepAny(1);   break;
      case "KeyS":       handle("shf"); break;
      case "KeyR":       handle("rpt"); break;
      case "KeyL":
        if (!S.rdList && !S.tvList && $("#btnLyr")?.style.display !== "none") handle("lyr");
        break;
      case "KeyE":       handle("eq");             break;
      case "KeyT":       handle("tv");             break;
      case "KeyF": {
        e.preventDefault();
        const box = $(S.rdList ? "#rdSearch" : S.tvList ? "#chSearch" : "#search");
        box.focus();
        box.select();
        break;
      }
    }
  });
}

let ctx, ctxHead, dlgTag, dlgAsk, plist;
let ctxRow = null;
let ctxX = 0, ctxY = 0;
let onYes  = null;
let tagTrack = null;
let tagFields = [];

export function initCtxMenu(){
  ctx     = $("#ctx");
  ctxHead = $("#ctxHead");
  dlgTag  = $("#dlgTag");
  dlgAsk  = $("#dlgAsk");
  plist   = $("#plist");
  tagFields = ["#tagTitle", "#tagArtist", "#tagAlbum"].map(s => $(s));

  plist.addEventListener("contextmenu", e => {
    e.preventDefault();
    open(e.clientX, e.clientY, e.target.closest(".row"));
  });
  ctx.addEventListener("click", onAction);

  ctxCh     = $("#ctxCh");
  ctxChHead = $("#ctxChHead");
  chlist    = $("#chlist");

  chlist.addEventListener("contextmenu", e => {
    e.preventDefault();
    openCh(e.clientX, e.clientY, e.target.closest(".row"));
  });
  ctxCh.addEventListener("click", onChAction);
  chlist.addEventListener("scroll", hide);

  addEventListener("pointerdown", e => { if (!e.target.closest(".ctx")) hide(); }, true);
  plist.addEventListener("scroll", hide);
  addEventListener("resize", hide);
  addEventListener("keydown", e => {
    if (e.key === "Escape") closeAll();
    if (e.key === "Enter" && dlgTag.classList.contains("on")){ e.preventDefault(); saveTag(); }
    if (e.key === "Enter" && $("#dlgCh").classList.contains("on")){ e.preventDefault(); $("#chSave").click(); }
  });

  $$("[data-close]").forEach(b => b.onclick = closeAll);
  $$(".mask").forEach(m => m.addEventListener("pointerdown", e => { if (e.target === m) closeAll(); }));
  $("#tagSave").onclick = saveTag;
  $("#askYes").onclick  = () => { const f = onYes; closeAll(); if (f) f(); };

  addEventListener("contextmenu", e => {
    if (e.target.closest("#plist")) return;
    if (e.target.closest("input, textarea")) return;
    e.preventDefault();
  });
}

function hide(){
  ctx.classList.remove("on");
  if (ctxCh) ctxCh.classList.remove("on");
  ctxChRow = null;
}

function closeAll(){
  ctx.classList.remove("on");
  $$(".mask").forEach(m => m.classList.remove("on"));
  tagTrack = null;
  onYes = null;
  if (ctxCh) ctxCh.classList.remove("on");
  ctxChRow = null;
}

let ctxCh, ctxChHead, chlist, ctxChRow = null;

function openCh(x, y, row){
  ctxChRow = row;
  const i = row ? chRows.indexOf(row) : -1;
  const kaynak = i >= 0 ? channelSource(i) : "";
  const kac = kaynak ? countInSource(kaynak) : 0;

  ctxChHead.textContent = i >= 0 ? (S.channels[i].name || "Channel") : "Channels";
  langOf(ctxChHead);

  $$("[data-need-row]", ctxCh).forEach(b => b.disabled = i < 0);

  const sil = ctxCh.querySelector('[data-a="chdelsrc"]');
  sil.disabled = !kaynak;
  sil.lastChild.textContent = kaynak
    ? "Remove list: " + kaynak + " (" + kac + ")"
    : "Remove this M3U list";

  ctxCh.querySelector('[data-a="chclear"]').disabled = !S.channels.length;
  ctxCh.classList.add("on");
  sound("popOpen");

  const b = ctxCh.getBoundingClientRect();
  ctxCh.style.left = Math.max(6, Math.min(x, innerWidth  - b.width  - 6)) + "px";
  ctxCh.style.top  = Math.max(6, Math.min(y, innerHeight - b.height - 6)) + "px";
}

function onChAction(e){
  const b = e.target.closest("button[data-a]");
  if (!b || b.disabled) return;
  const a = b.dataset.a;
  const row = ctxChRow;
  const i = row ? chRows.indexOf(row) : -1;
  hide();

  if (a === "chplay" && i >= 0) selectChannel(i);

  if (a === "chfav" && i >= 0){
    const c = S.channels[i];
    c.fav = !c.fav;
    const f = row.querySelector(".fav");
    if (f) f.classList.toggle("on", c.fav);
    if (S.chFavOnly) filterChannels();
    emit("state:dirty");
  }

  if (a === "chdel" && i >= 0){
    const c = S.channels[i];
    ask('Remove "' + (c.name || "this channel") + '" from the channels?', "Remove", () => removeChannel(S.channels.indexOf(c)));
  }

  if (a === "chdelsrc" && i >= 0){
    const kaynak = channelSource(i);
    if (kaynak) ask("Remove all " + countInSource(kaynak) + " channels of " + kaynak + "?", "Remove list", () => removeChannelSource(kaynak));
  }

  if (a === "chclear" && S.channels.length)
    ask("Remove all " + S.channels.length + " channels?", "Clear channels", () => clearChannels());
}

function open(x, y, row){
  ctxRow = row;
  ctxHead.textContent = row ? row._t.title : "Playlist";
  langOf(ctxHead);
  $$("[data-need-row]", ctx).forEach(b => b.disabled = !row);
  ctx.querySelector('[data-a="uncover"]').disabled = !(row && (row._t.cover || row._t.coverPath));
  ctx.querySelector('[data-a="delfolder"]').disabled = !(row && row._t.folder);
  ctx.querySelector('[data-a="clear"]').disabled = !S.tracks.length;
  ctx.classList.add("on");
  sound("popOpen");

  const b = ctx.getBoundingClientRect();
  ctx.style.left = Math.max(6, Math.min(x, innerWidth  - b.width  - 6)) + "px";
  ctx.style.top  = Math.max(6, Math.min(y, innerHeight - b.height - 6)) + "px";
  ctxX = x; ctxY = y;
}

async function onAction(e){
  const b = e.target.closest("button[data-a]");
  if (!b || b.disabled) return;
  const a = b.dataset.a, row = ctxRow, t = row && row._t;
  hide();

  if (a === "play" && row) select(rows.indexOf(row), true);

  if (a === "fav" && t){
    t.fav = !t.fav;
    row.querySelector(".fav").classList.toggle("on", t.fav);
    if (S.favOnly) applyFilter();
    emit("state:dirty");
  }

  if (a === "tag" && t) openTag(t);

  if (a === "cover" && t){
    const res = await pickCover();
    if (!res) return;

    if (t.path && res.path){
      const ok = await writeCover(t.path, res.path);
      if (!ok){
        writeFailed("Album cover", t.path);
        return;
      }

      const u = coverUrl(t.path);
      if (u){
        t.coverPath = null;
        retainTrackData(t,"cover",u+"&v="+Date.now());
      } else {
        retainTrackData(t,"cover",res.data);
        t.coverPath = res.path;
      }
    } else {
      retainTrackData(t,"cover",res.data);
      t.coverPath = res.path;
    }

    t.coverTried = true;
    if (track() === t) applyCover();
    emit("state:dirty");
  }

  if (a === "uncover" && t){
    if (t.path && !(await removeCover(t.path))){
      writeFailed("Album cover", t.path);
      return;
    }

    t.cover = null;
    t.coverPath = null;
    t.coverTried = true;
    if (track() === t) applyCover();
    emit("state:dirty");
  }

  if (a === "delfolder" && t && t.folder)
    ask("Remove all " + countInFolder(t.folder) + ' tracks in "' + t.folder + '"?',
        "Remove folder", () => removeFolder(t.folder));

  if (a === "del" && row)
    ask('Remove "' + t.title + '" from the playlist?', "Remove", () => removeRow(row));

  if (a === "clear")
    ask("Remove all " + S.tracks.length + " tracks from the playlist?",
        "Clear playlist", () => clearList());
}

function placeDialog(mask, anchor){
  const box = mask.querySelector(".dlg");
  box.style.visibility = "hidden";
  mask.classList.add("on");
  sound("popOpen");
  const b = box.getBoundingClientRect();

  let x = ctxX, y = ctxY;
  if (anchor){
    const r = anchor.getBoundingClientRect();
    x = r.left + r.width / 2 - b.width / 2;
    y = r.bottom + 8;
  } else if (!x && !y){
    x = (innerWidth - b.width) / 2;
    y = (innerHeight - b.height) / 2;
  }
  box.style.left = Math.max(8, Math.min(x, innerWidth  - b.width  - 8)) + "px";
  box.style.top  = Math.max(8, Math.min(y, innerHeight - b.height - 8)) + "px";
  box.style.visibility = "";
}

function openTag(t){
  tagTrack = t;
  tagFields[0].value = t.title;
  tagFields[1].value = t.artist;
  tagFields[2].value = t.album;
  placeDialog(dlgTag);
  setTimeout(() => tagFields[0].focus(), 20);
}

let tagSaving = false;

function writeFailed(what, path){
  const name = String(path || "file").split(/[\\/]/).pop();
  const message = what + ' could not be written to "' + name +
    '". Check that the file is writable and try again.';
  console.warn("[metadata] " + message);
  window.alert(message);
}

async function saveTag(){
  if (!tagTrack || tagSaving) return;
  const t = tagTrack;
  const title  = tagFields[0].value.trim() || t.title;
  const artist = tagFields[1].value.trim() || t.artist;
  const album  = tagFields[2].value.trim() || t.album;
  const saveButton = $("#tagSave");

  tagSaving = true;
  saveButton.disabled = true;

  const ok = !t.path || await writeTags(t.path, title, artist, album);

  tagSaving = false;
  saveButton.disabled = false;

  if (!ok){
    writeFailed("Track information", t.path);
    return;
  }

  t.title = title;
  t.artist = artist;
  t.album = album;

  const r = rows.find(r => r._t === t);
  if (r){
    r.querySelector(".t").textContent = t.title;
    r.querySelector(".a").textContent = t.artist;
  }

  if (track() === t){ refresh(); buildWave(); }
  buildFolders();
  applyFilter();
  emit("state:dirty");
  closeAll();
}

function ask(message, label, fn){
  $("#askMsg").textContent = message;
  $("#askYes").textContent = label;
  onYes = fn;
  placeDialog(dlgAsk);
}

export function initShell(){
  $("#btnMin").onclick  = enterMini;
  $("#btnExit").onclick = shutdown;
  $("#mbRestore").onclick = restore;
  $("#reboot").onclick    = restore;

  const link = $("#fmUrl");
  if (link) link.addEventListener("click", e => {
    e.preventDefault();
    openExternal(link.href);
  });

  if (!NATIVE) blockNativeDrop();
  else initResizeEdges();
}

async function initResizeEdges(){
  for (const edge of await winResizeEdges()){
    const strip = document.createElement("div");
    strip.className = "resize-edge e-" + edge;
    strip.addEventListener("pointerdown", e => startResize(e, strip, edge));
    document.body.appendChild(strip);
  }
}

function startResize(e, strip, edge){
  if (e.button !== 0) return;
  e.preventDefault();
  try { strip.setPointerCapture(e.pointerId); } catch (_){}

  const x0 = e.screenX, y0 = e.screenY;
  const started = winResize(edge, 0, 0, true).catch(() => false);
  let latest = null, sending = false;

  const flush = async () => {
    if (sending || !latest) return;
    sending = true;
    const { dx, dy } = latest;
    latest = null;
    try { if (await started) await winResize(edge, dx, dy); } catch (_){}
    sending = false;
    flush();
  };
  const move = ev => {
    latest = { dx: ev.screenX - x0, dy: ev.screenY - y0 };
    flush();
  };
  const end = ev => {
    if (ev.type === "pointerup") move(ev);
    strip.removeEventListener("pointermove", move);
    strip.removeEventListener("pointerup", end);
    strip.removeEventListener("pointercancel", end);
    emit("layout:changed");
  };

  strip.addEventListener("pointermove", move);
  strip.addEventListener("pointerup", end);
  strip.addEventListener("pointercancel", end);
}

async function minimize(){
  if (await winMinimize()) return;
  document.body.classList.remove("off");
  document.body.classList.add("min");
  const t = track();
  $("#mbT").textContent = t ? upper(t.title) : "—";
}

function restore(){
  document.body.classList.remove("min", "off");
  emit("layout:changed");
}

async function shutdown(){
  setPlay(false);
  await powerOff();

  if (await winClose()) return;
  document.body.classList.remove("powering-off");

  document.body.classList.remove("min");
  document.body.classList.add("off");

  if (window.opener){
    try { window.close(); } catch (_) {}
  }
}

function blockNativeDrop(){
  ["dragover", "drop"].forEach(ev =>
    addEventListener(ev, e => { e.preventDefault(); }, false));
}

const MINI_W = 300, MINI_H = 120, MINI_RIM = 6;
function miniWindow(){
  const cs = getComputedStyle(document.body);
  const px = name => parseFloat(cs.getPropertyValue(name)) || 0;
  const x = px("--sh-x"), t = px("--sh-t"), b = px("--sh-b");
  return {
    width: MINI_W + 2 * MINI_RIM + 2 * x,
    height: MINI_H + 2 * MINI_RIM + t + b,
    inset: { right: x, top: t },
  };
}
let miniArt, miniTitle, miniArtist, miniFill, miniHead, miniTime, miniPlay, miniBar;

export function initMini(){
  miniArt    = $("#miniArt");
  miniTitle  = $("#miniTitle");
  miniArtist = $("#miniArtist");
  miniFill   = $("#miniFill");
  miniHead   = $("#miniHead");
  miniTime   = $("#miniTime");
  miniPlay   = $("#miniPlay");
  miniBar    = $("#miniBar");

  miniPlay.onclick = () => {
    playPauseFx(miniPlay);
    toggle();
  };

  $("#miniBack").onclick = exitMini;

  let down = false;
  const at = e => {
    const r = miniBar.getBoundingClientRect();
    seekTo((e.clientX - r.left) / Math.max(1, r.width));
  };
  miniBar.addEventListener("pointerdown", e => {
    down = true;
    try { miniBar.setPointerCapture(e.pointerId); } catch (_){}
    at(e);
  });
  miniBar.addEventListener("pointermove", e => { if (down) at(e); });
  miniBar.addEventListener("pointerup",   () => { down = false; });
  miniBar.addEventListener("pointercancel", () => { down = false; });

  on("track:changed", paintMini);
  on("media:meta",    paintMini);
  on("tick",          paintMiniPos);
  on("play:changed",  v => setIcon(miniPlay, v ? "pause" : "play"));
  paintMini();
}

function paintMini(){
  if (extNow){
    miniTitle.textContent  = extNow.name || "—";
    miniArtist.textContent = extNow.where || "LIVE";
    langOf(miniArtist);
    paintMiniPos();
    return;
  }
  const t = track();
  miniTitle.textContent  = t ? t.title  : "—";
  const who = t ? (t.artist || t.album || "") : "";
  miniArtist.textContent = who;
  langOf(miniArtist);
  paintMiniPos();
}

function paintMiniPos(){
  if (extNow){
    const v = liveElement();
    const cur = v && isFinite(v.currentTime) ? v.currentTime : 0;
    if (liveBase === null || cur < liveBase) liveBase = cur;
    const sec = Math.max(0, cur - liveBase);
    miniTime.textContent = String(Math.floor(sec / 60)).padStart(2, "0") + ":" +
                           String(Math.floor(sec % 60)).padStart(2, "0");
    miniFill.style.width = "100%";
    miniHead.style.left  = "100%";
    return;
  }
  const p = Math.max(0, Math.min(1, S.pos));
  miniFill.style.width = (p * 100) + "%";
  miniHead.style.left  = (p * 100) + "%";
  const d = knownDuration();
  const sec = p * d;
  miniTime.textContent = String(Math.floor(sec / 60)).padStart(2, "0") + ":" +
                         String(Math.floor(sec % 60)).padStart(2, "0");
}

let miniBusy = false;

export async function enterMini(){
  if (miniBusy || document.body.classList.contains("miniview")) return;
  miniBusy = true;
  const body = document.body;
  try {
    sound("miniIn");
    setIcon(miniPlay, S.playing ? "pause" : "play");
    paintMini();
    body.classList.add("mini-hold", "miniview");

    const mw = miniWindow();
    if (!(await winMini(true, mw.width, mw.height, mw.inset))){
      body.classList.remove("mini-hold", "miniview");
      minimize();
      return;
    }
    await frames(2);
    body.classList.remove("mini-hold");
    replay(body, "mini-enter", 380);
  } finally {
    miniBusy = false;
  }
}

export async function exitMini(){
  if (miniBusy || !document.body.classList.contains("miniview")) return;
  miniBusy = true;
  const body = document.body;
  try {
    sound("miniOut");
    body.classList.add("fx-hold");
    body.classList.remove("miniview");
    await winMini(false);
    emit("layout:changed");
    await frames(2);
    body.classList.remove("fx-hold");
    replay(body, "fx-return", 420);
  } finally {
    miniBusy = false;
  }
}

let tipEl = null, tipTimer = null;

function smoothWheel(el){
  let target = el.scrollTop, running = false;

  const step = () => {
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    target = Math.max(0, Math.min(max, target));
    const diff = target - el.scrollTop;
    if (Math.abs(diff) < .6){ el.scrollTop = target; running = false; return; }
    el.scrollTop += diff * .28;
    requestAnimationFrame(step);
  };

  const NOTCH = 96;
  const AHEAD = 3;

  let maxCache = 0, maxAt = 0;
  el.addEventListener("wheel", e => {
    if (e.ctrlKey || e.shiftKey) return;
    const now = performance.now();
    if (now - maxAt > 200){ maxCache = el.scrollHeight - el.clientHeight; maxAt = now; }
    const max = maxCache;
    if (max <= 0) return;
    e.preventDefault();

    const raw = e.deltaMode === 0 ? e.deltaY / 100 : e.deltaY;
    let d = raw * NOTCH;
    d = Math.max(-NOTCH * 2, Math.min(NOTCH * 2, d));

    target = Math.max(0, Math.min(max, target + d));

    const lo = Math.max(0,   el.scrollTop - NOTCH * AHEAD);
    const hi = Math.min(max, el.scrollTop + NOTCH * AHEAD);
    target = Math.max(lo, Math.min(hi, target));

    if (!running){ running = true; requestAnimationFrame(step); }
  }, { passive: false });

  el.addEventListener("scroll", () => { if (!running) target = el.scrollTop; }, { passive: true });
}

export function fitArtwin(){
  const row = document.querySelector(".anmain");
  const aw  = document.querySelector(".anmain > .artwin");
  if (!row || !aw) return;
  const h = row.clientHeight, w = row.clientWidth;
  if (h > 0 && w > 0){
    const size = Math.max(48, Math.min(h, Math.floor(w * .72)));
    row.style.setProperty("--aw", size + "px");
  }
}

export function initScrollFade(){
  $$(".plist,.picklist").forEach(el => {
    if (el._vbar) return;

    const bar   = document.createElement("div");
    bar.className = "vbar";
    const thumb = document.createElement("div");
    thumb.className = "vthumb";
    bar.appendChild(thumb);
    el.parentNode.insertBefore(bar, el.nextSibling);
    el._vbar = bar;

    let hideT = 0, inside = false, dragging = false;

    const layout = () => {
      const ch = el.clientHeight, sh = el.scrollHeight;
      if (!ch || sh <= ch + 1){ bar.classList.remove("on"); return false; }

      bar.style.top    = el.offsetTop + "px";
      bar.style.height = ch + "px";

      const h = Math.max(18, Math.round(ch * ch / sh));
      const y = Math.round((el.scrollTop / (sh - ch)) * (ch - h));
      thumb.style.height = h + "px";
      thumb.style.top    = y + "px";
      return true;
    };

    let pend = false;
    const show = () => {
      if (pend) return;
      pend = true;
      requestAnimationFrame(() => {
        pend = false;
        if (!layout()) return;
        bar.classList.add("on");
        clearTimeout(hideT);
        if (!inside && !dragging)
          hideT = setTimeout(() => bar.classList.remove("on"), 1100);
      });
    };

    el.addEventListener("scroll", show, { passive: true });
    el.addEventListener("pointerenter", () => { inside = true;  show(); });
    el.addEventListener("pointerleave", () => { inside = false; show(); });

    if (window.ResizeObserver) new ResizeObserver(() => layout()).observe(el);
    new MutationObserver(() => layout()).observe(el, { childList: true });

    thumb.addEventListener("pointerdown", e => {
      e.preventDefault();
      dragging = true;
      thumb.classList.add("drag");
      thumb.setPointerCapture(e.pointerId);

      const ch = el.clientHeight, sh = el.scrollHeight;
      const span = ch - thumb.offsetHeight;
      const y0 = e.clientY, top0 = el.scrollTop;

      const move = ev => {
        if (span > 0) el.scrollTop = top0 + (ev.clientY - y0) * (sh - ch) / span;
      };
      const up = () => {
        dragging = false;
        thumb.classList.remove("drag");
        thumb.removeEventListener("pointermove", move);
        thumb.removeEventListener("pointerup", up);
        thumb.removeEventListener("pointercancel", up);
        show();
      };
      thumb.addEventListener("pointermove", move);
      thumb.addEventListener("pointerup", up);
      thumb.addEventListener("pointercancel", up);
    });

    smoothWheel(el);
    layout();
  });

  on("layout:changed", () => {
    fitMeta();
    $$(".plist,.picklist").forEach(el => el.dispatchEvent(new Event("scroll")));
    requestAnimationFrame(fitArtwin);
  });

  fitArtwin();
  addEventListener("resize", fitArtwin);
  const row = document.querySelector(".anmain");
  if (row && window.ResizeObserver) new ResizeObserver(fitArtwin).observe(row);
}

export function initTips(){
  tipEl = $("#tip");

  addEventListener("pointerover", e => {
    const el = e.target.closest && e.target.closest("[title],[data-tip]");
    if (!el){ hideTip(); return; }
    if (el.title){ el.dataset.tip = el.title; el.removeAttribute("title"); }
    const text = el.dataset.tip;
    if (!text){ hideTip(); return; }
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(el, text), 420);
  });

  ["pointerout", "pointerdown", "wheel", "keydown"].forEach(ev =>
    addEventListener(ev, hideTip, true));
  addEventListener("blur", hideTip);
}

function showTip(el, text){
  if (!el.isConnected) return;
  tipEl.textContent = text;
  tipEl.classList.add("on");
  const r = el.getBoundingClientRect(), t = tipEl.getBoundingClientRect();
  let x = r.left + r.width / 2 - t.width / 2;
  let y = r.bottom + 7;
  if (y + t.height > innerHeight - 6) y = r.top - t.height - 7;
  tipEl.style.left = Math.max(6, Math.min(x, innerWidth - t.width - 6)) + "px";
  tipEl.style.top  = Math.max(6, y) + "px";
}

function hideTip(){
  clearTimeout(tipTimer);
  if (tipEl) tipEl.classList.remove("on");
}

export function setMode(mode, quiet){
  if (!quiet && S.tv && !S.tvList && !S.rdList){
    rememberVideoState();
  }

  const was = S.rdList ? "radio" : (S.tvList ? "tv" : "music");

  if (was !== mode){
    if (was === "radio" || was === "tv"){
      stopStream();
      if (was === "radio") haltRadio();
      if (was === "tv") haltChannels();
      emit("now:clear");
    } else if (was === "music"){
      setPlay(false);
    }
  }

  S.rdList = mode === "radio";
  S.tvList = mode === "tv";
  if (mode === "music") loadDeferred();

  const bay = document.querySelector(".plbay");
  bay.classList.toggle("tv", S.tvList);
  bay.classList.toggle("rd", S.rdList);
  syncModeLamps();

  setLive(S.rdList || S.tvList);
  if (!extNow){ resetLiveBadge(); refresh(); }

  if (!quiet){
    if (mode === "tv" && !S.tv) setTv(true, true);
    if (mode !== "tv" && S.tv)  setTv(false, true);
    syncModeLamps();

    if (was !== mode && (mode === "tv" || mode === "radio")) resumeLast(mode);

    emit("state:dirty");
  }
}

export function setChannelList(on, quiet){ setMode(on ? "tv" : "music", quiet); }
export function setRadioList(on, quiet){ setMode(on ? "radio" : "music", quiet); }

export function initChannelDialog(){
  const dlg = $("#dlgCh");
  const f = ["#chName", "#chUrl", "#chGroup"].map(x => $(x));
  on("channel:new", () => {
    f.forEach(i => { i.value = ""; i.classList.remove("bad"); });
    placeDialog(dlg, $("#btnAddCh"));
    setTimeout(() => f[0].focus(), 20);
  });
  f[1].addEventListener("input", () => f[1].classList.remove("bad"));
  $("#chSave").onclick = () => {
    let url = f[1].value.trim();
    if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url) && webUrl("http://" + url)) url = "http://" + url;
    if (!webUrl(url)){
      f[1].classList.add("bad");
      f[1].title = "Enter a stream address such as http://radio.example/stream";
      f[1].focus();
      return;
    }
    addChannels([{ name: f[0].value.trim() || url, url, group: f[2].value.trim() }]);
    closeAll();
  };
}
