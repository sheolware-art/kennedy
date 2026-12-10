import { retainTrackData } from "./resources.js";
import { $, upper, BANDS_A, BANDS_EQ, ENABLE_DSP, EQ_RANGE_DB, FFT_SIZE, LYRICS_DEMO, PISTON_H, S, clamp, emit, esc, fetchLyrics, decProbe, decUrl, fmt, proxyUrlSync, wavePeaks, hash, nativeOk, on, shape, track, trackLevel, volAmp } from "./core.js";
import * as vjs from "./vjs.js";
import { announce, drawCaption, drawMeter } from "./meters.js";
import { NATIVE } from "./core.js";
import { webUrl } from "./net.js";

let ctx      = null;
let master   = null;
let analyser = null;
let filters  = [];
let graphHead     = null;
const wired  = new WeakSet();
const chains = new WeakMap();
const probeCache = new Map();

let freqDb  = null;
let vuAn = null, progAn = null, vuBuf = null;

let started = false;

export const isActive = () => started;

let dspBypass = false;
export const dspBypassed = () => dspBypass;

export const hz = s => parseFloat(s) * (/k/i.test(s) ? 1000 : 1);

const TILT_MAX_DB = 12;
const tiltDb = (() => {
  const fs  = BANDS_A.map(hz);
  const top = Math.max(300.1, fs[fs.length - 1]);
  return fs.map(f => {
    const t = Math.log10(Math.max(f, 300) / 300) / Math.log10(top / 300);
    return Math.max(0, Math.min(TILT_MAX_DB, TILT_MAX_DB * t));
  });
})();

function buildGraph(){
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    ctx = new AC();
    master   = ctx.createGain();
    analyser = ctx.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = .55;
    freqDb   = new Float32Array(analyser.frequencyBinCount);

    filters = BANDS_EQ.map((b, i) => {
      const f = ctx.createBiquadFilter();
      const value = Number.isFinite(S.eq[i]) ? clamp(S.eq[i]) : .5;
      f.type = "peaking";
      f.frequency.value = hz(b);
      f.Q.value = 1.1;
      f.gain.value = (value - .5) * EQ_RANGE_DB;
      return f;
    });
    filters.forEach((f, i) => { if (i) filters[i-1].connect(f); });
    filters[filters.length - 1].connect(master);
    master.connect(analyser);
    analyser.connect(ctx.destination);

    try {
      const taps = node => {
        const up = ctx.createGain();
        up.channelCount = 2;
        up.channelCountMode = "explicit";
        up.channelInterpretation = "speakers";
        const split = ctx.createChannelSplitter(2);
        node.connect(up);
        up.connect(split);
        return [0, 1].map(ch => {
          const a = ctx.createAnalyser();
          a.fftSize = 2048;
          a.smoothingTimeConstant = 0;
          split.connect(a, ch);
          return a;
        });
      };
      vuAn = taps(master);
      progAn = taps(filters[filters.length - 1]);
      vuBuf = new Uint8Array(vuAn[0].fftSize);
    } catch (e){ vuAn = null; progAn = null; }
    graphHead = filters[0];
    return true;
  } catch (e){
    console.warn("[dsp] audio context failed:", e);
    ctx = null;
    return false;
  }
}

async function allowed(url){
  if (!url) return false;
  if (url.startsWith("blob:") || url.startsWith("data:")) return true;
  if (/^https?:\/\/127\.0\.0\.1:\d+\//.test(url)) return true;
  let key;
  try { key = new URL(url, location.href).origin; } catch (e){ key = url; }
  if (probeCache.has(key)) return probeCache.get(key);
  let ok = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const r = await fetch(url, { headers: { Range: "bytes=0-1" }, cache: "no-store", signal: controller.signal });
    ok = !!r && (r.ok || r.status === 206 || r.status === 200);
    if (r.body) await r.body.cancel();
  } catch (e){
    ok = false;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
  if (probeCache.size >= 128) probeCache.delete(probeCache.keys().next().value);
  probeCache.set(key, ok);
  if (!ok) console.info("[dsp] source closed to Web Audio; playing directly.");
  return ok;
}

export function markCors(m, url){
  if (!ENABLE_DSP || !m || !url) return;
  if (m.tagName === "VIDEO") return;
  if (url.startsWith("blob:") || url.startsWith("data:")){
    m.removeAttribute("crossorigin");
    return;
  }
  m.crossOrigin = "anonymous";
}

const wiring = new Set();
const wireFail = new Set();

export async function attach(el, url){
  if (!ENABLE_DSP || !el) return false;

  if (el.tagName === "VIDEO") return false;
  if (wired.has(el)) return started;
  if (wireFail.has(el)) return false;
  if (wiring.has(el)) return started;

  wiring.add(el);
  try {
    if (!(await allowed(url))) return false;
    if (wired.has(el)) return started;
    if (!buildGraph()) return false;

    const src = ctx.createMediaElementSource(el);
    const level = ctx.createGain(), fade = ctx.createGain();
    src.connect(level);
    level.connect(fade);
    fade.connect(graphHead);
    chains.set(el, { level, fade });
    wired.add(el);
    started = true;

    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return true;
  } catch (e){
    wireFail.add(el);
    el.removeAttribute("crossorigin");
    console.info("[dsp] " + (el.id || el.tagName) +
      " could not join the Web Audio graph, playing directly:",
      (e && e.name) || e);
    return false;
  } finally {
    wiring.delete(el);
  }
}

export function resume(){
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
}

export function setGain(amp){
  if (!master) return false;
  const t = ctx.currentTime;
  master.gain.setTargetAtTime(Math.max(0, amp), t, .015);
  return true;
}

export function setBandDb(i, db){
  if (!filters[i]) return false;
  filters[i].gain.setTargetAtTime(db, ctx.currentTime, .02);
  return true;
}
export function applyEq(values){
  values.forEach((p, i) => setBandDb(i, (p - .5) * EQ_RANGE_DB));
}

const MAX_TAP = 24;

export const SPEC_FLOOR = -85;
export const SPEC_CEIL  = -25;

export function levels(centers, out){
  if (!started || !analyser || !freqDb) return false;
  analyser.getFloatFrequencyData(freqDb);

  const nyq  = ctx.sampleRate / 2;
  const bins = freqDb.length;
  const k    = Math.pow(2, 1/6);
  const span = SPEC_CEIL - SPEC_FLOOR;

  for (let i = 0; i < centers.length; i++){
    const f = centers[i];
    let a = Math.floor((f / k) / nyq * bins);
    let b = Math.ceil ((f * k) / nyq * bins);
    a = Math.max(0, Math.min(bins - 1, a));
    b = Math.max(a + 1, Math.min(bins, b));

    const step = Math.max(1, Math.ceil((b - a) / MAX_TAP));
    let sum = 0, n = 0, top = -Infinity;
    for (let j = a; j < b; j += step){
      const d = freqDb[j];
      if (d > -Infinity){ sum += d; n++; if (d > top) top = d; }
    }
    const db = n ? (sum / n) * .65 + top * .35 : -Infinity;

    let v = (db + tiltDb[i] - SPEC_FLOOR) / span;
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return true;
}

let audioEl = null, spareEl = null, videoEl = null, el = null;
let lastTick = 0;
let pendingSeek = false;
let loadToken = 0;

let decOn = false, decBase = 0, decTimer = null;

export const decActive = () => decOn;

export const media = () => el;
export const videoElement = () => videoEl;

let radioEl = null;
export const radioElement = () => radioEl;
let radioEq = true;
export function setRadioEq(on){ radioEq = !!on; }

export const liveElement  = () => (S.rdList && radioEl && radioEq) ? radioEl : videoEl;

export function duration(){
  return knownDuration() || 1;
}

export function knownDuration(){
  const t = track();
  if (t && t.dur > 0) return t.dur;
  if (el && isFinite(el.duration) && el.duration > 0) return el.duration;
  return 0;
}

let exactSeek = false;

function checkTimeline(){
  exactSeek = false;
  const t = track();
  if (!t || !t.path || !el || decOn) return;
  if (t.kind === "video" || nativeOk(t)) return;

  if (!(t.dur > 0)) return;
  const d = el.duration;
  if (!isFinite(d) || d <= 0) return;
  if (Math.abs(d - t.dur) / t.dur > 0.02){
    exactSeek = true;
    console.info("[seek] element duration " + fmt(d) + ", tag " + fmt(t.dur) +
                 " — seeking via decoded stream");
  }
}
export const seconds = () => S.pos * duration();
export const hasSrc  = () => !!(el && el.getAttribute("src"));

export function initPlayer(){
  audioEl = document.getElementById("audioEl");
  spareEl = document.getElementById("audioEl2");
  videoEl = document.getElementById("videoEl");
  radioEl = document.getElementById("radioEl");
  el = audioEl;

  const liveMode = () => S.tvList || S.rdList;

  if (!vjs.ready()){
    console.info("[vjs] video.js not found — streams fall back to the native decoder");
  }

  [audioEl, spareEl, videoEl, radioEl].filter(Boolean).forEach(m => {
    const localPlayback = () => m === el && !liveMode();

    m.addEventListener("loadedmetadata", () => {
      if (!localPlayback()) return;

      if (pendingSeek){
        pendingSeek = false;
        syncMedia();
      }

      const t = track();
      const mayAdoptDuration = t && !decOn &&
      (t.kind === "video" || !(t.dur > 0));

      if (
        mayAdoptDuration &&
        isFinite(m.duration) &&
        m.duration > 0 &&
        (!(t.dur > 0) || Math.abs(t.dur - m.duration) > .5)
      ){
        t.dur = m.duration;
        t.durText = Math.floor(m.duration / 60) + ":" +
        String(Math.floor(m.duration % 60)).padStart(2, "0");
        emit("media:meta", t);
      }

      checkTimeline();
      emit("tick");
    });

    const syncPlayingState = () => {
      if (m !== el || m.ended) return;

      const playing = !m.paused;
      if (S.playing === playing) return;

      S.playing = playing;
      lastTick = performance.now();
      if (playing) resume();

      emit("play:changed", playing);
      emit("state:dirty");
    };

    m.addEventListener("play", () => {
      if (m !== el) return;

      if (m === videoEl && tsInst && tsNeedsReload){
        tsNeedsReload = false;
        try { tsInst.load(); }
        catch (_) { dropStream(); }
      }

      syncPlayingState();
    });

    m.addEventListener("playing", () => {
      syncPlayingState();
      if (localPlayback()) emit("media:playing", track());
    });
    m.addEventListener("pause", () => { if (!m.error) syncPlayingState(); });

    m.addEventListener("ended", () => {
      if (m !== el) return;
      if (liveMode()){
        setPlay(false);
        return;
      }
      emit("media:ended");
    });

    m.addEventListener("timeupdate", () => {
      if (m !== el) return;
      if (liveMode()){
        emit("tick");
        return;
      }
      if (dragging) return;

      if (decOn){
        const d = duration();
        const abs = decBase + m.currentTime;
        if (d > 0) S.pos = clamp(abs / d);
        emit("tick");
        watchSegue();
        return;
      }

      if (!isFinite(m.duration) || m.duration <= 0){
        emit("tick");
        return;
      }

      const d = duration();
      if (d > 0){
        S.pos = clamp(m.currentTime / d);
        emit("tick");
      }
      watchSegue();
    });

    m.addEventListener("error", () => {
      if (!localPlayback() || !hasSrc()) return;
      const t = track();
      if (!t || !t.url) return;
      console.warn("[player] could not open source:", m.currentSrc);
      emit("media:failed", t);
    });
  });

  const screen = document.getElementById("screen");

  if (screen){
    screen.addEventListener("click", e => {
      if (e.target.closest && e.target.closest(".vjs-control-bar")) return;

      setTimeout(() => {
        if (el !== videoEl || !videoEl) return;

        const playing = !videoEl.paused && !videoEl.ended;
        if (S.playing === playing) return;

        S.playing = playing;
        lastTick = performance.now();
        emit("play:changed", playing);
        emit("state:dirty");
      }, 0);
    }, true);
  }

  lastTick = performance.now();
  setInterval(() => {
    const now = performance.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;

    const bypass = hasSrc() && !graphFeeds();
    if (bypass !== dspBypass){
      dspBypass = bypass;
      document.body.classList.toggle("dsp-bypass", bypass);
      emit("dsp:changed", bypass);
    }

    if (tsInst && videoEl?.paused && !tsNeedsReload){
      try {
        const b = videoEl.buffered;
        if (b.length && b.end(b.length - 1) - videoEl.currentTime > 30){
          tsNeedsReload = true;
          tsInst.unload();
        }
      } catch (_) {}
    }

    if (!S.playing || dragging || liveMode() || hasSrc()) return;

    S.pos += dt / duration();
    if (S.pos >= 1){
      S.pos = 0;
      emit("media:ended");
      return;
    }
    emit("tick");
  }, 250);

  ["pointerdown", "keydown"].forEach(ev =>
  addEventListener(ev, () => resume(), { once: true }));
}

let dragging = false;
export const setDragging = v => { dragging = v; };

let deferredLoad = false;

export async function loadCurrent(){
  if (!audioEl) return;
  if (S.rdList || S.tvList){ deferredLoad = true; return; }
  deferredLoad = false;
  const my = ++loadToken;
  const t = track();

  if (handoff && handoff.track === t && el === handoff.from){ takeHandoff(); return; }
  if (segue) cancelSegue();
  const want = t && t.kind === "video" ? videoEl : audioEl;
  const current = () => my === loadToken && track() === t && el === want;

  if (el && el !== want){ try { el.pause(); } catch (_){} }
  el = want;

  dropStream();

  const screen = document.getElementById("screen");
  if (screen) screen.classList.toggle("live", !!(t && t.kind === "video" && t.url));

  if (!t || !t.url){
    clearTimeout(decTimer);
    decOn = false; decBase = 0;
    [audioEl, spareEl, videoEl].filter(Boolean).forEach(m => {
      if (m.getAttribute("src")){ m.pause(); m.removeAttribute("src"); m.load(); }
    });
    applyVolume();
    return;
  }

  if (t.path && !(t.dur > 0) && !t.durTried){
    t.durTried = true;
    const pr = await decProbe(t.path);
    if (!current()) return;
    if (pr && pr.dur > 0){
      t.dur = pr.dur;
      t.durText = fmt(pr.dur);
      emit("track:changed");
    }
  }

  clearTimeout(decTimer);
  decOn = false;
  decBase = 0;
  exactSeek = false;
  let url = t.url;

  const needsDecode = t.kind !== "video" && !nativeOk(t);

  if (needsDecode){
    const total = Number.isFinite(t.dur) && t.dur > 0 ? t.dur : 0;
    const start = total > 0
    ? Math.min(clamp(S.pos) * total, Math.max(0, total - .05))
    : 0;

    const wav = decUrl(t.path, start, total);
    if (wav){
      decOn = true;
      decBase = start;
      url = wav;
    }
  }

  if (!current()) return;

  if (t.kind === "video" && vjs.ready()){
    pendingSeek = S.pos > 0;

    const opened = vjs.load(want, url, {
      autoplay: S.playing,

      onFatal: () => {
        setTimeout(() => {
          if (!current()) return;

          vjs.drop();
          markCors(want, url);
          want.src = url;
          want.load();
          applyVolume();

          if (S.playing) want.play().catch(() => {});
        }, 0);
      }
    });

    if (opened){
      applyVolume();
      return;
    }
  }

  if (want.getAttribute("src") !== url || want.error){
    markCors(want, url);
    want.src = url;
    want.load();
    checkTimeline();
    pendingSeek = !decOn && !exactSeek && S.pos > 0;
  } else if (!decOn){
    syncMedia();
  }

  applyVolume();

  const ok = await attach(want, url);
  if (!current()) return;
  if (ok){
    applyEq(S.eq);
    applyVolume();
  }
  deckTrack.set(want, t);
  applyLevel(want, false);
  if (S.level) ensureLevel(t);

  if (S.playing) want.play().catch(() => {});
}

export function loadDeferred(){
  if (deferredLoad) loadCurrent().catch(e => console.warn("[player] load failed:", e));
}

function decSeek(){
  clearTimeout(decTimer);
  decTimer = setTimeout(() => {
    const t = track();
    if (!t || !el || !t.path || t.kind === "video") return;

    decBase = clamp(S.pos) * duration();
    const url = decUrl(t.path, decBase, t.dur || 0);
    if (!url) return;

    decOn = true;
    markCors(el, url);
    el.src = url;
    el.load();
    applyVolume();
    if (S.playing) el.play().catch(() => {});
  }, 200);
}

export function applyVolume(){
  const amp  = volAmp(S.volume) * sleepFactor;
  const flat = Math.min(1, amp);

  if (videoEl) videoEl.volume = flat;

  if (radioEl){
    if (wired.has(radioEl) && el === radioEl && setGain(amp)) radioEl.volume = 1;
    else radioEl.volume = flat;
  }

  for (const deck of [audioEl, spareEl]){
    if (!deck) continue;
    if (isActive() && wired.has(deck) && setGain(amp)) deck.volume = 1;
    else deck.volume = flat;
  }
}

export function setPlay(v){
  if (v && S.rdList && (el !== liveElement() || !hasSrc())){
    emit("radio:resume");
    return;
  }

  S.playing = !!v;
  if (S.playing){
    resume();
    if (hasSrc()) el.play().catch(() => {});
  } else if (el){
    if (segue && segue.phase === "fading") cancelSegue();
    el.pause();
  }

  lastTick = performance.now();
  emit("play:changed", S.playing);
}

export const toggle = () => setPlay(!S.playing);

export function stop(){
  cancelSegue();
  if (S.rdList){
    emit("radio:stop");
    stopStream();
  } else {
    setPlay(false);
  }

  S.pos = 0;
  if (!S.rdList && !S.tvList) syncMedia();
  emit("tick");
  emit("state:dirty");
}

export function syncMedia(){
  clearTimeout(segueTimer);
  if (decOn){ decSeek(); return; }
  if (!hasSrc()) return;
  const d = duration();
  if (!isFinite(d) || d <= 0) return;
  if (exactSeek){ decSeek(); return; }
  try { el.currentTime = Math.max(0, Math.min(d - .05, S.pos * d)); } catch (_){}
}

export function seekTo(frac){
  S.pos = clamp(frac);
  if (!dragging) syncMedia();
  emit("tick");
}
export function seekBy(sec){
  S.pos = clamp(S.pos + sec / duration(), 0, .999);
  syncMedia();
  emit("tick");
}


const TARGET_LUFS = -14, RG_PREAMP = 4, LEVEL_GUESS_DB = -5;
const deckTrack = new WeakMap();

function levelDbOf(r){
  if (!r) return null;
  let db = r.src === "tag" ? r.gain + RG_PREAMP
         : Number.isFinite(r.lufs) ? TARGET_LUFS - r.lufs : NaN;
  if (!Number.isFinite(db)) return null;
  if (r.peak > 0) db = Math.min(db, 20 * Math.log10(.98 / r.peak));
  return Math.max(-20, Math.min(9, db));
}

let levelQueue = Promise.resolve();

async function ensureLevel(t){
  if (!t || !t.path || t.kind === "video" || (Number.isFinite(t.levelDb) && !t.levelStale) || t.levelTried) return;
  t.levelTried = true;
  const job = levelQueue.then(() => trackLevel(t.path));
  levelQueue = job.catch(() => null);
  const db = levelDbOf(await job.catch(() => null));
  if (db === null){
    t.levelFails = (t.levelFails || 0) + 1;
    if (t.levelFails < 3){
      t.levelTried = false;
      setTimeout(() => {
        if (S.level && [audioEl, spareEl].some(d => d && deckTrack.get(d) === t)) ensureLevel(t);
      }, 4000);
    }
    return;
  }
  t.levelDb = Math.round(db * 10) / 10;
  t.levelStale = false;
  emit("state:dirty");
  for (const deck of [audioEl, spareEl]) if (deck && deckTrack.get(deck) === t) applyLevel(deck, true);
}

function applyLevel(deck, smooth){
  const c = chains.get(deck);
  if (!c || !ctx) return;
  const t = deckTrack.get(deck);
  let db = 0;
  if (S.level && t && t.path && t.kind !== "video") db = Number.isFinite(t.levelDb) ? t.levelDb : LEVEL_GUESS_DB;
  c.level.gain.setTargetAtTime(Math.pow(10, db / 20), ctx.currentTime, smooth ? .5 : .005);
}

export function setLevelMode(on){
  S.level = !!on;
  for (const deck of [audioEl, spareEl]) if (deck) applyLevel(deck, true);
  if (S.level) ensureLevel(track());
}

let nextProvider = () => -1;
export function setNextProvider(fn){ nextProvider = fn; }

let segue = null, handoff = null, segueTimer = 0;
const blendSeconds = () => S.blend === "gapless" ? .05 : (parseFloat(S.blend) || 0);

export function setBlend(value){
  S.blend = ["off", "gapless", "3", "6", "10"].includes(value) ? value : "off";
  if (segue && segue.phase !== "fading") cancelSegue();
}

function remainingSec(){
  const t = track();
  if (!t || el !== audioEl) return NaN;
  if (decOn) return duration() - (decBase + el.currentTime);
  const d = el.duration;
  return isFinite(d) && d > 0 ? d - el.currentTime : NaN;
}

function watchSegue(){
  if (S.blend === "off" || !S.playing || dragging || S.rdList || S.tvList || handoff) return;
  const t = track();
  if (!t || t.kind === "video" || !t.url || el !== audioEl || !wired.has(audioEl)) return;
  const left = remainingSec();
  if (!isFinite(left)) return;
  const fade = blendSeconds();
  if (!segue && left < Math.max(14, fade + 8)) prepareSegue();
  if (!segue || segue.phase !== "ready") return;
  const lead = left - fade;
  if (lead <= .3){
    clearTimeout(segueTimer);
    segueTimer = setTimeout(startSegue, Math.max(0, lead * 1000 / (el.playbackRate || 1)));
  }
}

function prepareSegue(){
  const idx = nextProvider();
  const nt = S.tracks[idx];
  if (idx < 0 || !nt || nt.kind === "video" || !nt.url || !spareEl){ segue = { phase: "none" }; return; }

  let url = nt.url, dec = false;
  if (!nativeOk(nt)){
    const wav = decUrl(nt.path, 0, nt.dur > 0 ? nt.dur : 0);
    if (wav){ url = wav; dec = true; }
  }
  const deck = spareEl;
  try { deck.pause(); } catch (_){}
  markCors(deck, url);
  deck.preload = "auto";
  deck.src = url;
  deck.load();
  deckTrack.set(deck, nt);

  const my = segue = { phase: "loading", idx, track: nt, deck, from: audioEl, dec };
  attach(deck, url).then(ok => {
    if (segue !== my) return;
    if (!ok || !chains.has(deck) || !chains.has(my.from)){ segue = { phase: "none" }; return; }
    const g = chains.get(deck).fade.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(0, ctx.currentTime);
    applyLevel(deck, false);
    if (S.level) ensureLevel(nt);
    applyVolume();
    my.phase = "ready";
  });
}

function startSegue(){
  const s = segue;
  if (!s || s.phase !== "ready" || !S.playing || el !== s.from) return;
  const fade = Math.max(.05, blendSeconds());
  const now = ctx.currentTime;
  const n = 64, up = new Float32Array(n), down = new Float32Array(n);
  for (let i = 0; i < n; i++){
    const x = i / (n - 1);
    up[i] = Math.sin(x * Math.PI / 2);
    down[i] = Math.cos(x * Math.PI / 2);
  }
  const into = chains.get(s.deck).fade.gain, out = chains.get(s.from).fade.gain;
  into.cancelScheduledValues(now);
  out.cancelScheduledValues(now);
  into.setValueCurveAtTime(up, now, fade);
  out.setValueCurveAtTime(down, now, fade);
  try { s.deck.currentTime = 0; } catch (_){}
  s.deck.play().catch(() => {});

  s.phase = "fading";
  handoff = s;
  emit("segue:go", s.idx);
  setTimeout(() => endSegue(s), fade * 1000 + 150);
}

function takeHandoff(){
  const s = handoff;
  handoff = null;
  spareEl = s.from;
  audioEl = el = s.deck;
  clearTimeout(decTimer);
  decOn = s.dec;
  decBase = 0;
  exactSeek = false;
  pendingSeek = false;
  checkTimeline();
  applyVolume();
  emit("tick");
  if (!audioEl.paused) emit("media:playing", track());
}

function quiet(deck){
  if (!deck) return;
  try { deck.pause(); } catch (_){}
  if (deck.getAttribute("src")){ deck.removeAttribute("src"); deck.load(); }
  deckTrack.delete(deck);
}

function resetFade(deck, tc = .02){
  const c = chains.get(deck);
  if (!c || !ctx) return;
  c.fade.gain.cancelScheduledValues(ctx.currentTime);
  c.fade.gain.setTargetAtTime(1, ctx.currentTime, tc);
}

function endSegue(s){
  if (segue !== s) return;
  if (handoff === s){
    handoff = null;
    quiet(s.deck);
    resetFade(s.from);
  } else {
    quiet(s.from);
    resetFade(s.from, .001);
  }
  segue = null;
}

function cancelSegue(){
  clearTimeout(segueTimer);
  const s = segue;
  segue = null;
  handoff = null;
  if (!s || !s.deck) return;
  quiet(spareEl);
  resetFade(audioEl);
  resetFade(spareEl);
}

export function mixState(){
  const deck = d => {
    const c = chains.get(d);
    return d && {
      id: d.id, track: (deckTrack.get(d) || {}).title || "", paused: d.paused,
      time: +d.currentTime.toFixed(2),
      fade: c ? +c.fade.gain.value.toFixed(3) : null,
      level: c ? +c.level.gain.value.toFixed(3) : null
    };
  };
  return { decks: [deck(audioEl), deck(spareEl)], segue: segue ? segue.phase : "", cur: S.cur, sleep: +sleepFactor.toFixed(4) };
}

const SLEEP_FADE = 30, SLEEP_FLOOR_DB = -50;
let sleepFactor = 1, sleepTimer = 0;

export const sleepLeft = () => S.sleepAt ? Math.max(0, S.sleepAt - Date.now()) / 1000 : 0;

export function setSleep(minutes){
  clearInterval(sleepTimer);
  sleepTimer = 0;
  S.sleepAt = minutes > 0 ? Date.now() + minutes * 60000 : 0;
  sleepFactor = 1;
  applyVolume();
  if (S.sleepAt) sleepTimer = setInterval(sleepTick, 250);
  emit("sleep:changed", S.sleepAt);
}

function sleepTick(){
  const left = sleepLeft();
  emit("sleep:tick", left);
  const f = left >= SLEEP_FADE ? 1 : Math.pow(10, SLEEP_FLOOR_DB * (1 - left / SLEEP_FADE) / 20);
  if (f !== sleepFactor){ sleepFactor = f; applyVolume(); }
  if (left > 0) return;

  clearInterval(sleepTimer);
  sleepTimer = 0;
  S.sleepAt = 0;
  if (S.playing) setPlay(false);
  setTimeout(() => { sleepFactor = 1; applyVolume(); }, 400);
  emit("sleep:changed", 0);
}

on("track:changed", () => { loadCurrent().catch(e => console.warn("[player] load failed:", e)); });

const chans   = [];
let specEl = null;

const centers = BANDS_A.map(hz);

const live    = new Float32Array(BANDS_A.length);
let running   = false;

export function initAnalyzer(){
  const spec = document.getElementById("spec");
  if (!spec || chans.length) return;
  specEl = spec;

  BANDS_A.forEach(lbl => {
    const c = document.createElement("div");
    c.className = "ch";
    let rungs = "";
    for (let i = 1; i < 6; i++) rungs += '<i style="top:' + (i * 16.6) + '%"></i>';
    c.innerHTML =
      '<div class="chwell"><div class="rungs">' + rungs + '</div><div class="glow"></div>' +
      '<div class="pkbar"></div><div class="piston"></div></div>' +
      '<span class="chlbl">' + lbl + '</span>';
    spec.appendChild(c);
    chans.push({
      p: c.querySelector(".piston"),
      g: c.querySelector(".glow"),
      k: c.querySelector(".pkbar"),
      w: c.querySelector(".chwell"),
      travel: 63, v: 0, pk: 0,
      lp: -1, lk: -1, lg: -1, lo: -1
    });
  });

  fitBars();
  measure();
  addEventListener("resize", () => { fitBars(); measure(); });
  on("layout:changed", () => requestAnimationFrame(() => {
    fitBars();
    measure();
    if (!S.tv && S.playing && !running){ running = true; requestAnimationFrame(frame); }
  }));
  if (window.ResizeObserver) new ResizeObserver(() => { fitBars(); measure(); if (S.playing) wake(); }).observe(spec);

  if (!running){ running = true; requestAnimationFrame(frame); }

  on("play:changed", p => {
    if (p && !running){ running = true; requestAnimationFrame(frame); }
  });
}

const VU_FLOOR = -46;
const VU_PITCH = 5.5;
const VU_MIN   = 60;
const VU_MAX   = 170;

export const METERS = ["spec", "bars", "needle", "scope", "ridge", "eye", "osc", "gram", "loud"];
export const meterMode = () => vuMode;
export const isVu = () => vuMode !== "spec";

let vuMode = "spec", vuCv = null, vuCtx = null, vuDpr = 1;
let vuBars = [];
let vuIce = "127,212,255", vuTick = 0;
let vuWidth = 0, vuHeight = 0;

export function initVu(){
  vuCv = document.getElementById("vucv");
  if (!vuCv) return;
  vuCtx = vuCv.getContext("2d");

  const size = () => {
    if (!vuCv.clientWidth) return;
    if (vuMode !== "spec") wake();
    vuDpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(vuCv.clientWidth * vuDpr);
    const height = Math.round(vuCv.clientHeight * vuDpr);
    if (width === vuWidth && height === vuHeight) return;
    vuWidth = width;
    vuHeight = height;
    vuCv.width = width;
    vuCv.height = height;

    const want = Math.max(VU_MIN,
                 Math.min(VU_MAX, Math.round(vuCv.clientWidth / VU_PITCH)));
    if (want !== vuBars.length){
      const lo = 40, hi = 16000;
      const m  = Math.max(2, Math.ceil(want / 2));
      const k  = Math.pow(hi / lo, 1 / m);
      const c  = (want - 1) / 2;

      vuBars = Array.from({ length: want }, (_, i) => {
        const d   = c > 0 ? Math.abs(i - c) / c : 0;
        const idx = Math.min(m - 1, Math.round(d * (m - 1)));
        const f0  = lo * Math.pow(k, idx), f1 = f0 * k;
        const mid = Math.sqrt(f0 * f1);
        const t   = Math.log10(Math.max(mid, 300) / 300) / Math.log10(16000 / 300);
        return { lo: f0, hi: f1, tilt: Math.max(0, Math.min(12, 12 * t)),
                 v: 0, pk: 0, hold: 0 };
      });
    }

  };
  size();
  addEventListener("resize", size);
  on("layout:changed", () => requestAnimationFrame(size));
  if (window.ResizeObserver) new ResizeObserver(size).observe(vuCv);

  const bay = document.querySelector(".analyzer");
  if (bay){
    bay.addEventListener("click", e => {
      if (e.target.closest(".artwin, .videobay")) return;
      nextMeter();
    });
  }
}

export function setMeter(mode, quiet){
  vuMode = METERS.includes(mode) ? mode : "spec";
  S.meter = vuMode;
  if (!quiet) announce(vuMode);
  if (vuCtx && vuCv.width) vuCtx.clearRect(0, 0, vuCv.width, vuCv.height);

  const bay = document.querySelector(".analyzer");
  if (bay){
    bay.classList.toggle("vu", vuMode !== "spec");
    bay.dataset.meter = vuMode;
  }
  document.querySelectorAll('.cap[data-k="meter"]')
    .forEach(b => b.classList.toggle("act", true));

  if (!quiet) emit("state:dirty");
  if (!running){ running = true; requestAnimationFrame(frame); }
}

export function nextMeter(){
  const i = METERS.indexOf(vuMode);
  setMeter(METERS[(i + 1) % METERS.length]);
}

const VU_FLOOR_DB = -72;
const VU_CEIL_DB  = -26;

let vuPhase = 0, vuLevelSm = 0;

function accentRgb(){
  if ((vuTick++ % 30) === 0){
    const c = getComputedStyle(document.documentElement)
                .getPropertyValue("--ice-rgb");
    if (c) vuIce = c.trim();
  }
  return vuIce;
}

function vuLevel(live){
  let raw = 0;

  if (live && analyser && freqDb){
    analyser.getFloatFrequencyData(freqDb);
    const bins = freqDb.length;
    const top = Math.max(1, Math.floor(bins * 0.55));
    let sum = 0, cnt = 0, peak = -Infinity;
    for (let i = 1; i < top; i++){
      const d = freqDb[i];
      if (d === -Infinity) continue;
      if (d > peak) peak = d;
      sum += d;
      cnt++;
    }
    if (cnt){
      const db = peak * 0.6 + (sum / cnt) * 0.4;
      raw = (db - VU_FLOOR_DB) / (VU_CEIL_DB - VU_FLOOR_DB);
    }
  } else if (S.playing){
    raw = 0.45 + Math.sin(vuPhase * 0.6) * 0.22 + Math.sin(vuPhase * 1.7) * 0.1;
  }

  if (raw < 0) raw = 0; else if (raw > 1) raw = 1;
  vuLevelSm += (raw - vuLevelSm) * (raw > vuLevelSm ? 0.35 : 0.08);
  return vuLevelSm;
}

function paintBars(live){
  if (!vuCtx || !vuCv.width) return false;

  const w = vuCv.width, h = vuCv.height;
  const n = vuBars.length;
  if (!n) return false;

  const ok = live && analyser && freqDb;
  if (ok) analyser.getFloatFrequencyData(freqDb);

  if ((vuTick++ % 30) === 0){
    const c = getComputedStyle(document.documentElement)
                .getPropertyValue("--ice-rgb");
    if (c) vuIce = c.trim();
  }
  const ice = vuIce;

  const nyq  = ctx ? ctx.sampleRate / 2 : 22050;
  const bins = freqDb ? freqDb.length : 0;
  const slot = w / n;
  const bw   = Math.max(1, Math.round(slot * .62));
  const foot = Math.round(2 * vuDpr);
  const span = h - foot * 2;
  const cap  = Math.max(2, Math.round(2 * vuDpr));
  const rad  = Math.min(bw / 2, 1.5 * vuDpr);
  const round = typeof vuCtx.roundRect === "function";

  vuCtx.clearRect(0, 0, w, h);
  let moving = false;

  for (let i = 0; i < n; i++){
    const b = vuBars[i];
    let t = 0;

    if (ok && bins){
      const a = Math.max(0, Math.min(bins - 1, Math.floor(b.lo / nyq * bins)));
      const z = Math.max(a + 1, Math.min(bins, Math.ceil(b.hi / nyq * bins)));
      const st = Math.max(1, Math.ceil((z - a) / 10));

      let top = -Infinity, sum = 0, cnt = 0;
      for (let j = a; j < z; j += st){
        const d = freqDb[j];
        if (d > top) top = d;
        if (d > -Infinity){ sum += d; cnt++; }
      }
      if (cnt){
        const db = top * .72 + (sum / cnt) * .28;
        t = (db + b.tilt - VU_FLOOR_DB) / (VU_CEIL_DB - VU_FLOOR_DB);
        if (t < 0) t = 0; else if (t > 1) t = 1;
      }
    }

    b.v += (t - b.v) * (t > b.v ? .95 : .24);
    if (b.v >= b.pk){ b.pk = b.v; b.hold = 14; }
    else if (b.hold > 0) b.hold--;
    else b.pk = Math.max(b.v, b.pk - .026);

    if (b.v > .004 || b.pk > .004) moving = true;

    const x  = Math.round(i * slot + (slot - bw) / 2);
    const bh = Math.max(foot, b.v * span);

    vuCtx.fillStyle = "rgba(" + ice + "," + (.22 + b.v * .78).toFixed(2) + ")";
    if (round){
      vuCtx.beginPath();
      vuCtx.roundRect(x, h - bh, bw, bh, [rad, rad, 0, 0]);
      vuCtx.fill();
    } else {
      vuCtx.fillRect(x, h - bh, bw, bh);
    }

    const py = h - Math.max(foot, b.pk * span) - cap;
    vuCtx.fillStyle = b.pk > .9 ? "rgba(255,179,64,.95)" : "rgba(" + ice + ",.9)";
    vuCtx.fillRect(x, py, bw, cap);
  }
  if (drawCaption(vuCtx, w, h, vuDpr, ice)) moving = true;
  return moving;
}

const vuL = new Float32Array(2048), vuR = new Float32Array(2048);

function paintMeter(live){
  if (!vuCtx || !vuCv.width) return false;
  const ok = live && analyser && freqDb;
  if (ok) analyser.getFloatFrequencyData(freqDb);
  const taps = vuMode === "loud" && progAn ? progAn : vuAn;
  if (ok && taps){
    taps[0].getFloatTimeDomainData(vuL);
    taps[1].getFloatTimeDomainData(vuR);
  }
  return drawMeter(vuMode, vuCtx, vuCv.width, vuCv.height, vuDpr, accentRgb(), {
    live: !!(ok && vuAn), playing: S.playing, dt: frameDt,
    freq: ok ? freqDb : null, nyq: ctx ? ctx.sampleRate / 2 : 22050, rate: ctx ? ctx.sampleRate : 44100,
    left: vuL, right: vuR
  });
}

function fitBars(){
  if (!specEl || !chans.length) return;
  const w = specEl.clientWidth;
  if (w <= 0) return;

  const n = chans.length;
  const gap = 4;
  const first = specEl.querySelector(".ch");
  const capRaw = first ? parseFloat(getComputedStyle(first).maxWidth) : 44;
  const cap = isFinite(capRaw) ? capRaw : 44;

  const cw = Math.max(5, Math.min(Math.floor(cap), Math.floor((w - gap * (n - 1)) / n)));
  specEl.classList.toggle("tight", cw < 24);
  const next = cw + "px";
  if (specEl.style.getPropertyValue("--chw") !== next)
    specEl.style.setProperty("--chw", next);
}

function measure(){
  chans.forEach(c => { c.travel = Math.max(20, c.w.clientHeight - PISTON_H); });
}

const graphFeeds = () => started && !!el && wired.has(el);
const FRAME_GAP = 1000 / 30;
let lastFrameAt = 0, frameDt = 1 / 30;

function wake(){
  if (!running && !S.tv){ running = true; requestAnimationFrame(frame); }
}

function frame(now){
  const at = Number(now) || performance.now();
  if (at - lastFrameAt < FRAME_GAP - 4){
    requestAnimationFrame(frame);
    return;
  }
  frameDt = clamp((at - lastFrameAt) / 1000, 1 / 60, .1);
  lastFrameAt = at;
  let moving = false;

  if (S.tv){
    running = false;
    return;
  }

  const view = vuMode === "spec" ? specEl : vuCv;
  if (!view || !view.clientWidth){
    running = false;
    return;
  }

  if (vuMode !== "spec"){
    const live = S.playing && graphFeeds();
    moving = vuMode === "bars" ? paintBars(live) : paintMeter(live);

    if (!S.playing && !moving){
      running = false;
      return;
    }

    requestAnimationFrame(frame);
    return;
  }

  const real = S.playing && graphFeeds() && levels(centers, live);

  for (let i = 0; i < chans.length; i++){
    const c = chans[i];
    let t;
    if (real){
      t = live[i];
    } else if (S.playing){

      const env = Math.sin(i / chans.length * Math.PI) * .86 + .18;
      t = (Math.random() * .65 + .3) * env;
    } else {
      t = 0;
    }

    c.v += (t - c.v) * (t > c.v ? .55 : .16);
    c.pk = Math.max(c.pk - .009, c.v);

    const travel = c.travel;
    const yp = Math.round(-c.v * travel * 2) / 2;
    const yk = Math.round(-(c.pk * travel + PISTON_H - 3) * 2) / 2;
    const hg = Math.round(Math.max(3, c.v * travel + 4) * 2) / 2;
    const og = Math.round((.35 + c.v * .65) * 100) / 100;

    if (yp !== c.lp){ c.p.style.transform = "translateY(" + yp + "px)"; c.lp = yp; }
    if (yk !== c.lk){ c.k.style.transform = "translateY(" + yk + "px)"; c.lk = yk; }
    if (hg !== c.lg){ c.g.style.height = hg + "px"; c.lg = hg; }
    if (og !== c.lo){ c.g.style.opacity = og; c.lo = og; }

    if (c.v > .002 || c.pk > .002) moving = true;
  }

  if (!S.playing && !moving){ running = false; return; }
  requestAnimationFrame(frame);
}

let wave, dim, lit, clip, wHead, tCur, tRem;
let videoProgress;
let waveSpan = 0;
let fakeWaveTrack = null, fakeWaveValue = null;

export function initWaveform(){
  wave = $("#wave"); dim = $("#waveDim"); lit = $("#waveLit");
  clip = $("#waveClip"); wHead = $("#waveHead");
  tCur = $("#tCur"); tRem = $("#tRem");
  videoProgress = $("#videoProgress");

  let down = false, lastX = 0, curPos = 0;

  const sensAt = (e, r) => {
    const dy = Math.max(0, Math.abs(e.clientY - (r.top + r.height / 2)) - r.height / 2);
    return dy < 8 ? 1 : Math.max(.02, 30 / (30 + dy));
  };

  wave.addEventListener("pointerdown", e => {
    const r = wave.getBoundingClientRect();
    down = true;
    lastX = e.clientX;
    curPos = clamp((e.clientX - r.left) / Math.max(1, r.width));
    setDragging(true);
    wave.classList.add("drag");
    try { wave.setPointerCapture(e.pointerId); } catch (_){}
    seekTo(curPos);
    showTip(e.clientX - r.left, curPos * duration(), 1);
  });

  wave.addEventListener("pointermove", e => {
    const r = wave.getBoundingClientRect();

    if (!down){
      const p = clamp((e.clientX - r.left) / Math.max(1, r.width));
      showTip(e.clientX - r.left, p * duration(), 0);
      return;
    }

    const sens = sensAt(e, r);
    curPos = clamp(curPos + ((e.clientX - lastX) / Math.max(1, r.width)) * sens);
    lastX = e.clientX;
    seekTo(curPos);
    showTip(curPos * r.width, curPos * duration(), sens < 1 ? 2 : 1);
  });

  wave.addEventListener("pointerleave", () => { if (!down) hideTip(); });

  const up = () => {
    if (!down) return;
    down = false;
    wave.classList.remove("drag");
    setDragging(false);
    hideTip();
    syncMedia();
  };
  wave.addEventListener("pointerup", up);
  wave.addEventListener("pointercancel", up);

  wave.addEventListener("wheel", e => {
    if (!track()) return;

    e.preventDefault();

    const adim = e.shiftKey ? 300 : 15;
    seekBy(e.deltaY < 0 ? adim : -adim);

    const r = wave.getBoundingClientRect();
    showTip(
      clamp(S.pos) * r.width,
            clamp(S.pos) * duration(),
            1
    );
  }, { passive: false });

  if (videoProgress){
    let videoDown = false;

    const videoSeekAt = e => {
      const r = videoProgress.getBoundingClientRect();

      const p = clamp(
        (e.clientX - r.left) / Math.max(1, r.width)
      );

      seekTo(p);
      paint();
    };

    videoProgress.addEventListener("pointerdown", e => {
      videoDown = true;
      setDragging(true);

      try {
        videoProgress.setPointerCapture(e.pointerId);
      } catch (_) {}

      videoSeekAt(e);
    });

    videoProgress.addEventListener("pointermove", e => {
      if (videoDown){
        videoSeekAt(e);
      }
    });

    const stopVideoSeek = () => {
      if (!videoDown) return;

      videoDown = false;
      setDragging(false);
      syncMedia();
    };

    videoProgress.addEventListener("pointerup", stopVideoSeek);
    videoProgress.addEventListener("pointercancel", stopVideoSeek);
  }

  if (window.ResizeObserver){
    new ResizeObserver(() => buildWave()).observe(wave);
  } else {
    addEventListener("resize", () => buildWave());
  }

  on("track:changed", () => buildWave());
  on("media:meta", () => paint());
  on("tick", () => paint());
  on("layout:changed", () => requestAnimationFrame(buildWave));

  requestAnimationFrame(buildWave);
}

let wTip = null;
let tipTimer = null;

function ensureTip(){
  if (wTip || !wave) return;

  wTip = document.createElement("div");

  Object.assign(wTip.style, {
    position: "absolute",
    bottom: "calc(100% + 7px)",
                left: "0",
                transform: "translateX(-50%)",
                padding: "3px 7px",
                borderRadius: "3px",
                font: "600 10px/1.35 var(--fd, ui-monospace, monospace)",
                letterSpacing: ".09em",
                color: "#e2ecf3",
                background: "rgba(6,8,10,.95)",
                boxShadow: "0 0 0 1px rgba(0,0,0,.9),0 5px 12px rgba(0,0,0,.75)",
                pointerEvents: "none",
                whiteSpace: "nowrap",
                opacity: "0",
                transition: "opacity .12s linear",
                zIndex: "6"
  });

  wave.appendChild(wTip);
}

function showTip(x, sec, mod){
  ensureTip();
  if (!wTip) return;
  clearTimeout(tipTimer);
  wTip.textContent = fmt(sec) + (mod === 2 ? "  ·  FINE" : "");
  wTip.style.left = Math.round(x) + "px";
  wTip.style.opacity = "1";
  if (mod === 1) tipTimer = setTimeout(hideTip, 900);
}

function hideTip(){
  clearTimeout(tipTimer);
  if (wTip) wTip.style.opacity = "0";
}

let waveJob = 0;

let WAVE_BAR = 1;
let WAVE_GAP = 2;
let WAVE_PITCH = 3;

function syncWavePixelGrid(){
  if (!wave) return;

  const dpr = Math.max(1, window.devicePixelRatio || 1);

  WAVE_BAR = 1 / dpr;

  WAVE_GAP = 2 / dpr;

  WAVE_PITCH = WAVE_BAR + WAVE_GAP;

  wave.style.setProperty("--wave-bar", WAVE_BAR + "px");
  wave.style.setProperty("--wave-gap", WAVE_GAP + "px");
}

function waveCount(w){
  return Math.max(32, Math.floor((w + WAVE_GAP) / WAVE_PITCH));
}

function drawBars(amp){
  const w = wave.clientWidth;
  const h = wave.clientHeight - 6;
  const span = amp.length * WAVE_PITCH - WAVE_GAP;

  const bars = amp
    .map(a => '<i style="height:' + Math.max(2, Math.round(a * h)) + 'px"></i>')
    .join("");

  dim.innerHTML = bars;
  lit.innerHTML = bars;
  dim.style.width = span + "px";
  lit.style.width = span + "px";
  wave.style.setProperty("--wspan", span + "px");
  waveSpan = span;
  paint();
}

export function buildWave(){
  if (!wave) return;

  const t = track();

  const isVideo = !!(t && t.kind === "video");
  wave.classList.toggle("video-seek", isVideo);

  const seekbar = wave.closest(".seekbar");

  if (seekbar){
    seekbar.classList.toggle("video-seekbar", isVideo);
  }

  if (videoProgress){
    videoProgress.classList.toggle("on", isVideo);
  }

  if (isVideo){
    paint();
    return;
  }

  syncWavePixelGrid();

  const w = wave.clientWidth;
  if (w < 8) return;

  const n = waveCount(w);

  if (t && Array.isArray(t.peaks) && t.peaks.length){
    drawBars(resample(t.peaks, n).map(v => v / 255));
    return;
  }

  const seed = t ? hash(t.artist + "|" + t.album + "|" + t.title) : 1;

  if (t){
    let fake = fakeWaveTrack === t ? fakeWaveValue : null;

    if (!fake){
      fake = shape(800, seed);
      fakeWaveTrack = t; fakeWaveValue = fake;
    }

    drawBars(resample(fake, n));
  } else {
    drawBars(shape(n, seed));
  }

  if (!t || !t.path || t.peaksTried) return;
  if (!(t.dur > 0)) return;
  if (t.dur > 900){ t.peaksTried = true; return; }
  t.peaksTried = true;

  const my = ++waveJob;
  wavePeaks(t.path, Math.min(800, Math.max(128, n * 2)), t.dur).then(arr => {
    if (!arr || !arr.length){
      t.peaksFails = (t.peaksFails || 0) + 1;
      if (t.peaksFails < 3){
        t.peaksTried = false;
        setTimeout(() => { if (track() === t) buildWave(); }, 3000);
      }
      return;
    }
    if (my !== waveJob || track() !== t) { t.peaksTried = false; return; }
    retainTrackData(t, "peaks", arr);
    if (my === waveJob && track() === t) buildWave();
  });
}

function resample(src, n){
  if (!src.length) return [];
  if (src.length === n) return src.slice();
  const out = new Array(n);
  const adim = src.length / n;
  for (let i = 0; i < n; i++){
    const a = Math.floor(i * adim);
    const b = Math.min(src.length, Math.max(a + 1, Math.floor((i + 1) * adim)));
    let m = 0;
    for (let k = a; k < b; k++) if (src[k] > m) m = src[k];
    out[i] = m;
  }
  return out;
}

export function paint(){
  if (!wave) return;

  const p = clamp(S.pos);
  const isVideo = wave.classList.contains("video-seek");

  if (isVideo){
    if (videoProgress){
      videoProgress.style.setProperty(
        "--video-progress",
        (p * 100).toFixed(3) + "%"
      );

      videoProgress.setAttribute(
        "aria-valuenow",
        Math.round(p * 1000)
      );
    }
  } else {
    const span = waveSpan || wave.clientWidth;
    const x = Math.round(p * span);

    clip.style.width = x + "px";
    wHead.style.left = x + "px";
  }

  if (S.rdList || S.tvList){
    const v = liveElement();
    const on = !!(v && v.getAttribute("src"));
    tCur.textContent = fmt(on && isFinite(v.currentTime) ? v.currentTime : 0);
    tRem.textContent = on && S.playing ? "LIVE" : "-00:00";
    return;
  }

  const d = knownDuration();
  tCur.textContent = fmt(p * d);
  tRem.textContent = "-" + fmt(Math.max(0, d - p * d));
}

let bay, linesEl, srcEl;
let data = [];
let now  = -1;
let token = 0;

export function initLyrics(){
  bay     = $("#lyrBay");
  linesEl = $("#lyrLines");
  srcEl   = $("#lyrSrc");

  on("track:changed", () => loadFor(track()));
  on("tick", () => sync(false));
  on("layout:changed", () => requestAnimationFrame(() => sync(true)));

  render(LYRICS_DEMO.map(s => ({ t: null, f: null, s })), "NO LYRICS · ADD A MATCHING .LRC FILE NEXT TO THE TRACK");
}

function timeOf(line, i, n){
  if (line.t != null) return line.t;
  const d = duration();
  return ((i + .5) / n) * d;
}

function render(list, label){
  data = list;
  now  = -1;
  linesEl.innerHTML = list.map(l => "<p>" + esc(l.s) + "</p>").join("");
  srcEl.textContent = label;
  sync(true);
}

export async function loadFor(t){
  const my = ++token;
  if (!t || !t.path){
    render(LYRICS_DEMO.map(s => ({ t: null, f: null, s })), "NO LYRICS · ADD A MATCHING .LRC FILE NEXT TO THE TRACK");
    return;
  }

  if (t.lyrics === undefined) t.lyrics = null;
  let res = t.lyrics;
  if (!res){
    res = await fetchLyrics(t.path);
    if (my !== token) return;
    retainTrackData(t, "lyrics", res || { source: "", synced: false, lines: [] });
  }
  res = t.lyrics;

  if (!res.lines || !res.lines.length){
    render(
      LYRICS_DEMO.map(s => ({ t: null, f: null, s })),
           "NO LYRICS · ADD A MATCHING .LRC FILE NEXT TO THE TRACK"
    );
    return;
  }

  const list = res.lines.map(l => ({
    t: res.synced ? l.t : null,
    f: null,
    s: l.s
  }));

  const label =
  (res.synced ? "LRC · " : "TAG · ") +
  upper(res.source || "EMBEDDED");

  render(list, label);
}

export function sync(force){
  if (!data.length || !linesEl) return;
  const sec = seconds();
  const n = data.length;
  let lo = 0, hi = n - 1;
  while (lo < hi){
    const mid = Math.ceil((lo + hi) / 2);
    if (timeOf(data[mid], mid, n) <= sec) lo = mid;
    else hi = mid - 1;
  }
  const i = lo;
  if (i === now && !force) return;
  const prev = now;
  now = i;

  const ps = linesEl.children;
  if (force){
    for (let k = 0; k < ps.length; k++) ps[k].className = "";
  } else {
    if (ps[prev]) ps[prev].className = "";
    if (ps[prev + 1]) ps[prev + 1].className = "";
  }
  if (ps[i]) ps[i].className = "now";
  if (ps[i + 1]) ps[i + 1].className = "soon";

  const el = ps[i];
  if (!el) return;
  linesEl.style.transform = "translateY(" + (-(el.offsetTop + el.offsetHeight / 2)) + "px)";
}

export function playStream(url){
  if (!webUrl(url)) return;
  const m = liveElement();
  if (!m || !url) return;
  const stream = ++streamToken;
  if (forgetNativeError) forgetNativeError();
  loadToken++;
  clearTimeout(decTimer);
  decOn = false; decBase = 0;
  if (audioEl){ try { audioEl.pause(); } catch (_){} }
  if (m !== videoEl && videoEl){ try { videoEl.pause(); } catch (_){} }
  el = m;
  if (m === radioEl) markCors(m, url);
  if (m === radioEl) wireRadio(url);
  const screen = document.getElementById("screen");
  if (screen) screen.classList.add("live");
  if (m !== radioEl) m.removeAttribute("crossorigin");
  dropStream();

  failing = { token: stream, fn: () => streamFailed(m) };
  if (!attachStream(url, m, stream)){
    if (NATIVE && new URL(url).origin !== location.origin) url = proxyUrlSync(url);
    m.removeAttribute("src");
    if (m.getAttribute("src") !== url){
      m.src = url;
      m.load();
    }
  }
  const onError = () => { if (stream === streamToken && el === m) failStream(stream); };
  m.addEventListener("error", onError);
  forgetNativeError = () => { m.removeEventListener("error", onError); forgetNativeError = null; };

  applyVolume();
  m.play().catch(() => {});
  S.playing = true;
  emit("play:changed", true);
}

let failing = null;
let forgetNativeError = null;

function failStream(token){
  if (failing && failing.token === token && token === streamToken) failing.fn();
  else dropStream();
}

function streamFailed(m){
  streamToken++;
  failing = null;
  if (forgetNativeError) forgetNativeError();
  dropStream();
  try { m.pause(); m.removeAttribute("src"); m.load(); } catch (_){}
  const screen = document.getElementById("screen");
  if (screen) screen.classList.remove("live");
  S.playing = false;
  emit("play:changed", false);
  emit("stream:failed");
}

let tsInst = null;
let tsNeedsReload = false;
let streamToken = 0;

const HLS_RE  = /\.m3u8(\?|$)/i;
const DASH_RE = /\.mpd(\?|$)/i;

function dropStream(){
  tsNeedsReload = false;
  vjs.drop();
  if (tsInst){
    for (const method of ["pause", "unload", "detachMediaElement", "destroy"]) {
      try { tsInst[method](); } catch (_) {}
    }
    tsInst = null;
  }
}

function vjsAttach(url, target, viaProxy, token = streamToken){
  const m = target || videoEl;
  if (!vjs.ready() || !m || !url) return false;
  dropStream();

  return vjs.load(m, url, {
    proxy  : !!viaProxy,
    onFatal: () => {
      if (token !== streamToken || m !== el) return;

      if (viaProxy && !NATIVE){
        console.warn("[tv] proxy failed, trying direct");
        setTimeout(() => {
          if (token === streamToken && m === el) vjsAttach(url, m, false, token);
        }, 0);
        return;
      }
      console.warn("[tv] video.js could not open the stream");
      setTimeout(() => {
        if (token === streamToken && m === el) failStream(token);
      }, 0);
    }
  });
}

function tsAttach(url, viaProxy, token = streamToken){
  const M = window.mpegts;
  if (!M || !M.isSupported || !M.isSupported()) return false;
  dropStream();
  try {
    const src = viaProxy ? (proxyUrlSync(url) || url) : url;
    tsInst = M.createPlayer(
      { type: "mpegts", isLive: true, url: src },
      {
        enableStashBuffer         : true,
        stashInitialSize          : 384 * 1024,
        lazyLoad                  : true,
        lazyLoadMaxDuration       : 30,
        lazyLoadRecoverDuration   : 10,
        autoCleanupSourceBuffer   : true,
        autoCleanupMaxBackwardDuration: 30,
        autoCleanupMinBackwardDuration: 10,
        liveBufferLatencyChasing  : true,
        liveBufferLatencyMaxLatency: 6,
        liveBufferLatencyMinRemain : 1.5,
        enableWorker              : true
      }
    );

    tsInst.on(M.Events.ERROR, () => {
      if (token !== streamToken || videoEl !== el) return;
      if (viaProxy && !NATIVE){
        console.warn("[tv] proxy failed, trying direct");
        if (tsAttach(url, false, token)) videoEl.play().catch(() => {});
        return;
      }
      console.warn("[tv] ts stream could not be opened");
      failStream(token);
    });

    tsInst.attachMediaElement(videoEl);
    tsInst.load();
    return true;
  } catch (e){ dropStream(); return false; }
}

function wireRadio(url){
  if (!ENABLE_DSP || !radioEl) return false;
  if (wired.has(radioEl)) return started;
  if (wireFail.has(radioEl)) return false;
  if (!/^https?:\/\/127\.0\.0\.1:\d+\//.test(url || "")) return false;
  if (!buildGraph()) return false;
  try {
    ctx.createMediaElementSource(radioEl).connect(graphHead);
    wired.add(radioEl);
    started = true;
    return true;
  } catch (e){
    console.warn("[radio] eq chain unavailable:", e);
    return false;
  }
}

const NATIVE_STREAM = /\.(mp4|m4v|webm|mov|mp3|aac|m4a|ogg|opus|flac|wav)(\?|$)/i;

function attachStream(url, m, token = streamToken){
  const target = m || videoEl;
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.origin === location.origin && parsed.pathname === "/" && parsed.searchParams.has("u"))
      url = parsed.searchParams.get("u");
  } catch (_) { return false; }
  if (!webUrl(url)) return false;

  const viaProxy = !!proxyUrlSync(url);

  if (HLS_RE.test(url) || DASH_RE.test(url))
    return vjsAttach(url, target, viaProxy, token);

  if (target === videoEl && !NATIVE_STREAM.test(url)){

    if (tsAttach(url, viaProxy, token)) return true;
    return vjsAttach(url, target, viaProxy, token);
  }

  return false;
}

let pendingTry = null;

export function cancelStream(){
  streamToken++;
  if (pendingTry){ const f = pendingTry; pendingTry = null; f(); }
}

export function tryStream(url, timeout){
  return new Promise(resolve => {
    cancelStream();
    const stream = ++streamToken;
    loadToken++;
    clearTimeout(decTimer);
    decOn = false; decBase = 0;
    const m = liveElement();
    if (!m || !url) return resolve(false);
    if (audioEl){ try { audioEl.pause(); } catch (_){} }
    if (m !== videoEl && videoEl){ try { videoEl.pause(); } catch (_){} }
    el = m;
    if (m === radioEl) markCors(m, url);
    if (m === radioEl) wireRadio(url);
    const screen = document.getElementById("screen");
    if (screen) screen.classList.add("live");

    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      if (pendingTry === abort) pendingTry = null;
      clearTimeout(timer);
      m.removeEventListener("playing", onOk);
      m.removeEventListener("loadeddata", onOk);
      m.removeEventListener("error", onErr);
      if (ok){
        S.playing = true;
        emit("play:changed", true);
      } else if (stream === streamToken) {
        dropStream();
        try { m.pause(); m.removeAttribute("src"); m.load(); } catch (_) {}
      }
      resolve(ok);
    };
    const onOk  = () => finish(true);
    const onErr = () => finish(false);
    const abort = () => { try { m.pause(); } catch (_){} finish(false); };
    pendingTry = abort;

    m.addEventListener("playing", onOk);
    m.addEventListener("loadeddata", onOk);
    m.addEventListener("error", onErr);
    const timer = setTimeout(() => finish(false), timeout || 7000);

    try {
      m.pause();
      if (m !== radioEl) m.removeAttribute("crossorigin");
      dropStream();
      if (attachStream(url, m, stream)){
        applyVolume();
        m.play().catch(() => {});
      } else {
        m.src = url;
        m.load();
        applyVolume();
        m.play().catch(() => {});
      }
    } catch (e){ finish(false); }
  });
}

export function stopStream(){
  cancelStream();
  failing = null;
  if (forgetNativeError) forgetNativeError();
  loadToken++;
  dropStream();
  [videoEl, radioEl].forEach(m => {
    if (!m) return;
    try {
      m.pause();
      m.removeAttribute("src");
      m.load();
    } catch (_){}
  });
  const screen = document.getElementById("screen");
  if (screen) screen.classList.remove("live");
  el = audioEl;
  S.playing = false;
  emit("play:changed", false);
}
