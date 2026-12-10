import {MAX_STATIONS,MAX_PLAY_URLS,rememberUrl,station,trimRadioCache} from "./resources.js";
import { powerOff } from "./fx.js";
import { fold, langOf, upper, LEVEL_VERSION } from "./core.js";
import { applyAccent, NATIVE, pickM3u, proxyUrl, proxyUrlSync, readM3u, RADIO_MIRRORS, RADIO_MIRRORS_ALT, RADIO_DEFAULTS, RADIO_SEED, RADIO_LIMIT, loadRadioConfig, saveRadioConfig, loadRadioCache, saveRadioCache, probeStream, streamInfo, $, $$, DEMO_TRACKS, PRESETS, S, addFiles, addDropped, addFolder, debounce, emit, esc, fileUrl, loadState, makeTrack, on, releaseTrack, saveState, secOf, setIcon, track } from "./core.js";
import { cancelStream, playStream, setNextProvider, setPlay, setRadioEq, stopStream, tryStream, radioElement, videoElement } from "./audio.js";
import { fetchLimited, webUrl } from "./net.js";

let plist, fstrip, fPrev, fNext, searchBox, btnFav, plEmpty;
export let rows = [];

export function initPlaylist(){
  plist     = $("#plist");
  fstrip    = $("#fstrip");
  fPrev     = $("#fPrev");
  fNext     = $("#fNext");
  searchBox = $("#search");
  btnFav    = $("#btnFav");
  plEmpty   = $("#plEmpty");

  wireSorting();
  wireSearch();
  wireButtons();

  on("media:ended", onEnded);
  on("media:failed", onFailed);
  setNextProvider(nextIndex);
  on("segue:go", i => select(i));
  on("media:playing", onPlaying);
  on("media:meta", t => {
    const r = rows.find(r => r._t === t);
    if (r) r.querySelector(".d").textContent = t.durText;
  });
}

const UNPLAYABLE = "This file is missing or its format cannot be played";
let failStreak = 0;

function markFailed(t, failed){
  t.failed = failed;
  const r = rows.find(r => r._t === t);
  if (!r) return;
  r.classList.toggle("dead", failed);
  if (failed) r.title = UNPLAYABLE;
  else { r.removeAttribute("title"); delete r.dataset.tip; }
}

function onPlaying(t){
  failStreak = 0;
  if (t && t.failed){
    markFailed(t, false);
    emit("media:meta", t);
  }
}

function onFailed(t){
  markFailed(t, true);
  if (track() !== t) return;
  emit("media:meta", t);
  if (!S.playing) return;

  failStreak++;
  if (failStreak < modeIndexes().length && step(1, true)) return;

  failStreak = 0;
  setPlay(false);
}

export function loadDemo(){
  S.tracks = DEMO_TRACKS.map(d => Object.assign(makeTrack({
    title: d[0], artist: d[1], album: d[2],
    dur: secOf(d[3]), durText: d[3],
    fmt: "FLAC", rate: "24 bit · 44.1 kHz", bitrate: 1058, folder: ""
  }), { demo: true }));
  rebuild();
}

function rowHtml(t, i){
  return '<span class="n"><i class="led"></i><b class="num">' +
           String(i + 1).padStart(2, "0") + '</b></span>' +
         '<span class="t">' + esc(t.title)  + '</span>' +
         '<span class="a">' + esc(t.artist) + '</span>' +
         '<span class="d">' + esc(t.durText)+ '</span>' +
         '<span class="vu"><i></i><i></i><i></i><i></i></span>' +
         '<span class="fav"></span>';
}

function addRow(t, i, parent = plist){
  const r = document.createElement("div");
  r.className = "row" + (i === S.cur ? " cur" : "") + (t.failed ? " dead" : "");
  if (t.failed) r.title = UNPLAYABLE;
  r._t = t;
  r.innerHTML = rowHtml(t, i);
  const fav = r.querySelector(".fav");
  fav.innerHTML = '<svg class="hi"><use href="#ico-heart"/></svg>';
  fav.classList.toggle("on", !!t.fav);
  fav.addEventListener("pointerdown", e => e.stopPropagation());
  fav.addEventListener("click", e => {
    e.stopPropagation();
    e.preventDefault();
    toggleFav(r);
  });

  r.onclick = e => {
    if (trackSorted()) return;
    if (e.target.closest(".fav")) return;
    select(rows.indexOf(r), true);
  };
  parent.appendChild(r);
  rows.push(r);
  return r;
}

let listBuild = 0;
export async function rebuild(){
  const generation = ++listBuild;
  rows = [];
  plist.replaceChildren();
  plist.inert = true;
  for (let start = 0; start < S.tracks.length; start += 100) {
    if (generation !== listBuild) return;
    const frag = document.createDocumentFragment();
    const end = Math.min(start + 100, S.tracks.length);
    for (let i = start; i < end; i++) addRow(S.tracks[i], i, frag);
    plist.appendChild(frag);
    if (end < S.tracks.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (generation !== listBuild) return;
  plist.inert = false;
  if (S.cur >= S.tracks.length) S.cur = 0;
  markCurrent();
  buildFolders();
  applyFilter();
  refreshEmpty();
  syncFavButton();
  emit("list:changed");
}

function markCurrent(){
  rows.forEach((r, i) => r.classList.toggle("cur", i === S.cur));
}

export function select(i, cal){
  if (!S.tracks.length) return;
  if (i < 0) i = 0;

  S.cur = i % S.tracks.length;
  S.pos = 0;

  if (cal) S.playing = true;

  const chosen = S.tracks[S.cur];
  if (chosen && chosen.kind === "video"){
    S.lastVideoPath = chosen.path || "";
    S.lastVideoPos = 0;
    S.lastVideoPlaying = !!S.playing;
  }

  markCurrent();
  syncFavButton();
  scrollIntoView();
  emit("track:changed");

  if (cal) emit("play:changed", true);
  emit("state:dirty");
}

export function rememberVideoState(){
  const current = S.tracks[S.cur];
  if (!current || current.kind !== "video") return;

  S.lastVideoPath = current.path || "";
  S.lastVideoPos = Math.max(0, Math.min(.999, Number(S.pos) || 0));
  S.lastVideoPlaying = !!S.playing;
}

export function resumeLastVideo(){
  let i = S.tracks.findIndex(t =>
  t &&
  t.kind === "video" &&
  t.path === S.lastVideoPath
  );

  if (i < 0){
    i = S.tracks.findIndex(t => t && t.kind === "video");
  }

  if (i < 0){
    stopStream();
    return false;
  }

  const selected = S.tracks[i];
  const sameVideo = selected.path === S.lastVideoPath;
  const shouldPlay = sameVideo && S.lastVideoPlaying;

  S.cur = i;
  S.pos = sameVideo ? S.lastVideoPos : 0;
  S.lastVideoPath = selected.path || "";

  S.playing = false;
  markCurrent();
  syncFavButton();
  scrollIntoView();
  emit("track:changed");

  if (shouldPlay){
    setPlay(true);
  }

  emit("state:dirty");
  return true;
}

function modeIndexes(){
  const q = fold(S.query.trim());
  const out = [];
  S.tracks.forEach((t, i) => { if (matchTrack(t, q)) out.push(i); });
  return out;
}

let planned = null;

function shufflePick(idx){
  if (!planned || planned.from !== S.cur || planned.idx === S.cur || !idx.includes(planned.idx)){
    const other = idx.filter(i => i !== S.cur);
    planned = { from: S.cur, idx: other[Math.floor(Math.random() * other.length)] };
  }
  return planned.idx;
}

export function nextIndex(){
  if (S.repeat) return S.tracks[S.cur] ? S.cur : -1;
  const idx = modeIndexes();
  if (!idx.length) return -1;
  if (S.shuffle && idx.length > 1) return shufflePick(idx);
  const at = idx.indexOf(S.cur);
  if (at < 0) return idx[0];
  return at + 1 < idx.length ? idx[at + 1] : -1;
}

export function step(d, sarmaYok){
  const idx = modeIndexes();
  if (!idx.length) return false;

  if (S.shuffle && d > 0 && idx.length > 1){
    const n = shufflePick(idx);
    planned = null;
    select(n);
    return true;
  }

  const at = idx.indexOf(S.cur);
  if (at < 0){
    select(idx[d >= 0 ? 0 : idx.length - 1]);
    return true;
  }

  const next = at + (d >= 0 ? 1 : -1);
  if (next < 0 || next >= idx.length){
    if (sarmaYok) return false;
    select(idx[next < 0 ? idx.length - 1 : 0]);
    return true;
  }

  select(idx[next]);
  return true;
}

export function syncMode(){
  buildFolders();
  applyFilter();
  refreshEmpty();

  const cur = S.tracks[S.cur];
  if (!cur || !inMode(cur)){
    if (cur && !isVideo(cur)) rememberAudioState();
    let next = -1, pos = 0;
    if (!S.tv){
      next = S.tracks.indexOf(lastAudio);
      if (next < 0 && S.lastAudioPath)
        next = S.tracks.findIndex(t => !isVideo(t) && t.path === S.lastAudioPath);
      if (next >= 0) pos = S.lastAudioPos;
    }
    if (next < 0) next = S.tracks.findIndex(inMode);
    S.cur = next;
    S.pos = pos;
    markCurrent();
    emit("track:changed");
    return true;
  }
  return false;
}

let lastAudio = null;

function rememberAudioState(){
  const current = S.tracks[S.cur];
  if (!current || isVideo(current)) return;
  lastAudio = current;
  S.lastAudioPath = current.path || "";
  S.lastAudioPos = Math.max(0, Math.min(.999, Number(S.pos) || 0));
}

function onEnded(){
  S.pos = 0;

  if (S.repeat){
    emit("track:changed");
    return;
  }

  if (!step(1, true)){
    S.playing = false;
    emit("play:changed", false);
  }
}

function scrollIntoView(){
  const r = rows[S.cur];
  if (!r || r.style.display === "none") return;
  const top = r.offsetTop, h = r.offsetHeight;
  const vt = plist.scrollTop, vh = plist.clientHeight;
  if (top < vt) plist.scrollTop = top - 4;
  else if (top + h > vt + vh) plist.scrollTop = top + h - vh + 4;
}

function toggleFav(r){
  r._t.fav = !r._t.fav;
  r.querySelector(".fav").classList.toggle("on", r._t.fav);
  if (S.favOnly) applyFilter();
  emit("state:dirty");
}
function toggleFavCurrent(){
  const r = rows[S.cur];
  if (r) toggleFav(r);
}
function syncFavButton(){
  btnFav.classList.toggle("act", S.favOnly);
}

function makeSortable(list, commit){
  let row = null, arm = null, y0 = 0, moveY = 0, frame = 0, justEnded = false;

  list.addEventListener("pointerdown", e => {
    if (e.button || list.inert) return;
    justEnded = false;
    const r = e.target.closest && e.target.closest(".row");
    if (!r || r.parentNode !== list || e.target.closest(".fav")) return;
    arm = r; y0 = e.clientY;
    try { r.setPointerCapture(e.pointerId); } catch (_){}
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  });

  function onMove(e){
    if (!arm) return;
    if (!row){
      if (Math.abs(e.clientY - y0) < 4) return;
      row = arm;
      row.classList.add("drag");
      list.classList.add("sorting");
    }
    e.preventDefault();

    moveY = e.clientY;
    if (!frame) frame = requestAnimationFrame(moveRow);
  }

  function moveRow(){
    frame = 0;
    if (!row) return;

    const pb = list.getBoundingClientRect();
    if (moveY < pb.top + 22) list.scrollTop -= 7;
    else if (moveY > pb.bottom - 22) list.scrollTop += 7;

    const others = $$(".row", list).filter(r => r !== row && r.style.display !== "none");
    let before = null;
    for (const r of others){
      const b = r.getBoundingClientRect();
      if (moveY < b.top + b.height / 2){ before = r; break; }
    }
    if (before){ if (before.previousSibling !== row) list.insertBefore(row, before); }
    else if (list.lastChild !== row) list.appendChild(row);
  }

  function end(){
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    if (frame){ cancelAnimationFrame(frame); frame = 0; moveRow(); }
    if (row){
      row.classList.remove("drag");
      list.classList.remove("sorting");
      justEnded = true;
      commit();
    }
    row = arm = null;
  }

  return () => {
    if (!justEnded) return false;
    justEnded = false;
    return true;
  };
}

const renumber = list => list.forEach((r, i) => r.querySelector(".num").textContent = String(i + 1).padStart(2, "0"));

let trackSorted = () => false;
let channelSorted = () => false;
let stationSorted = () => false;

function wireSorting(){
  trackSorted = makeSortable(plist, commitOrder);
}

export function commitOrder(){
  rows = $$(".row", plist);
  S.tracks = rows.map(r => r._t);
  S.cur = rows.findIndex(r => r.classList.contains("cur"));
  if (S.cur < 0) S.cur = 0;
  renumber(rows);
  emit("list:changed");
  emit("state:dirty");
}

function wireSearch(){
  const search = debounce(() => applyFilter(), 80);
  searchBox.oninput = () => { S.query = searchBox.value; search(); };
  fPrev.onclick = () => fstrip.scrollBy({ left: -160, behavior: "smooth" });
  fNext.onclick = () => fstrip.scrollBy({ left:  160, behavior: "smooth" });
  fstrip.addEventListener("scroll", updateArrows);
  wireChipSort();
  addEventListener("resize", updateArrows);
}

export const isVideo = t => !!t && t.kind === "video";
export const inMode  = t => isVideo(t) === !!S.tv;

function matchTrack(t, q){
  if (!t || !inMode(t)) return false;
  if (q && !fold(t.title + " " + t.artist + " " + t.album).includes(q)) return false;
  if (S.folder && t.folder !== S.folder) return false;
  if (S.favOnly && !t.fav) return false;
  return true;
}

export function visibleTrack(t){
  return matchTrack(t, fold(S.query.trim()));
}

export function applyFilter(){
  const q = fold(S.query.trim());
  rows.forEach(r => {
    const show = matchTrack(r._t, q) ? "" : "none";
    if (r.style.display !== show) r.style.display = show;
  });
}

function chip(label, value){
  const wrap = document.createElement("div");
  wrap.className = "tgroup chipwrap";
  wrap.dataset.folder = value;

  const face = document.createElement("div");
  face.className = "tface";

  const b = document.createElement("button");
  b.className = "cap fchip" + (value === S.folder ? " sel" : "");
  b.textContent = label;
  langOf(b);
  b.title = label;
  b.onclick = () => {
    if (chipJustSorted){ chipJustSorted = false; return; }
    S.folder = value;
    [...fstrip.children].forEach(c => {
      const inner = c.querySelector(".fchip");
      if (inner) inner.classList.toggle("sel", c === wrap);
    });
    applyFilter();
    emit("state:dirty");
  };

  face.appendChild(b);
  wrap.appendChild(face);
  fstrip.appendChild(wrap);
}

export function buildFolders(){
  const names = [...new Set(
    S.tracks.filter(inMode).map(t => t.folder).filter(Boolean)
  )];

  const label = value => value.replace(/\/+$/, "").split("/").pop() || value;
  const rank = new Map(S.folderOrder.map((value, i) => [value, i]));
  const position = value => rank.get(value) ?? rank.get(label(value)) ?? Infinity;

  names.sort((a, b) => {
    const ra = position(a);
    const rb = position(b);
    if (ra !== rb) return ra - rb;
    return label(a).localeCompare(label(b), "tr") || a.localeCompare(b, "tr");
  });

  if (S.folder && !names.includes(S.folder)){
    const matches = names.filter(value => label(value) === S.folder);
    S.folder = matches.length === 1 ? matches[0] : "";
  }

  S.folderOrder = names.slice();
  const counts = new Map();
  names.forEach(value => {
    const name = label(value);
    counts.set(name, (counts.get(name) || 0) + 1);
  });

  fstrip.innerHTML = "";
  chip(S.tv ? "ALL VIDEOS" : "ALL TRACKS", "");
  names.forEach(value => {
    const name = label(value);
    chip(counts.get(name) > 1 ? value : name, value);
  });
  updateArrows();
}

let chipDrag = null, chipArm = null, chipX0 = 0, chipJustSorted = false;

function wireChipSort(){
  fstrip.addEventListener("pointerdown", e => {
    chipJustSorted = false;
    const c = e.target.closest(".chipwrap");
    if (!c || !c.dataset.folder) return;
    chipArm = c; chipX0 = e.clientX;
  });

  fstrip.addEventListener("pointermove", e => {
    if (!chipArm) return;
    if (!chipDrag){
      if (Math.abs(e.clientX - chipX0) < 5) return;
      chipDrag = chipArm;
      chipDrag.classList.add("drag");
      fstrip.classList.add("sorting");
      try { fstrip.setPointerCapture(e.pointerId); } catch (_){}
    }
    const others = [...fstrip.children].filter(c => c !== chipDrag && c.dataset.folder);
    let before = null;
    for (const c of others){
      const r = c.getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2){ before = c; break; }
    }
    if (before){ if (before.previousSibling !== chipDrag) fstrip.insertBefore(chipDrag, before); }
    else if (fstrip.lastChild !== chipDrag) fstrip.appendChild(chipDrag);
  });

    const endChip = () => {
      if (chipDrag){
        chipDrag.classList.remove("drag");
        fstrip.classList.remove("sorting");
        chipJustSorted = true;
        S.folderOrder = [...fstrip.children]
        .map(c => c.dataset.folder).filter(Boolean);
        emit("state:dirty");
      }
      chipDrag = chipArm = null;
    };
    fstrip.addEventListener("pointerup", endChip);
    fstrip.addEventListener("pointercancel", endChip);
}


function updateArrows(){
  if (!fstrip) return;
  const over = fstrip.scrollWidth - fstrip.clientWidth > 1;
  fPrev.disabled = !over || fstrip.scrollLeft <= 0;
  fNext.disabled = !over || fstrip.scrollLeft >= fstrip.scrollWidth - fstrip.clientWidth - 1;
}

function wireButtons(){
  initDrop();
  $("#btnAddFiles").onclick = () =>
  grab(() => addFiles(S.tv ? "video" : "audio"));
  $("#btnAddFolder").onclick = () => grab(addFolder);
  btnFav.onclick = () => {
    S.favOnly = !S.favOnly;
    btnFav.classList.toggle("act", S.favOnly);
    applyFilter();
    emit("state:dirty");
  };
}

function initDrop(){
  let depth = 0;
  let busy = false;

  const kapat = () => {
    depth = 0;
    document.body.classList.remove("drop");
  };

  const dosyaVar = e =>
    !!e.dataTransfer &&
    Array.from(e.dataTransfer.types || []).indexOf("Files") >= 0;

  addEventListener("dragenter", e => {
    if (!dosyaVar(e)) return;
    e.preventDefault();
    depth++;
    document.body.classList.add("drop");
  });

  addEventListener("dragover", e => {
    if (!dosyaVar(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });

  addEventListener("dragleave", e => {
    if (!dosyaVar(e)) return;
    depth--;
    if (depth <= 0) kapat();
  });

  addEventListener("drop", async e => {
    if (!dosyaVar(e)) return;
    e.preventDefault();
    kapat();
    if (busy) return;

    busy = true;
    try {
      const list = await addDropped(e.dataTransfer.files);
      if (list.length) addTracks(list);
      else console.info("[drop] no audio or video found to add");
    } catch (err){
      console.warn("[drop] could not add:", err);
    } finally {
      busy = false;
    }
  });
}

let grabbing = false;
async function grab(fn){
  if (grabbing) return;
  grabbing = true;
  let list = [];
  try { list = await fn(); }
  catch (e){
    console.warn("[playlist] add failed:", e);
    window.alert("The files could not be added (" + ((e && e.message) || e) + "). Please try again.");
    return;
  }
  finally { grabbing = false; }
  addTracks(list);
}

export function addTracks(list){
  if (!list || !list.length) return;
  if (S.tracks.length && S.tracks.every(t => t.demo)){
    if (S.playing && !S.rdList && !S.tvList) setPlay(false);
    S.tracks = [];
    S.cur = 0;
    S.pos = 0;
  }
  const wasEmpty = !S.tracks.length;
  const paths = new Set(S.tracks.map(t => t.path).filter(Boolean));
  let bytes=savedBytes(snapshot()),limited=false;
  list.forEach(t => {
    if (t.path && paths.has(t.path)) { releaseTrack(t); return; }
    const size=savedBytes(savedTrack(t))+1;
    if(S.tracks.length>=10000||bytes+size>MAX_SAVED_BYTES){limited=true;releaseTrack(t);return;}
    bytes+=size;if(t.path)paths.add(t.path);S.tracks.push(t);
  });
  if(limited)capacityMessage();
  rebuild();
  emit("state:dirty");

  if (wasEmpty || S.cur < 0){
    const idx = S.tracks.findIndex(inMode);
    if (idx >= 0) select(idx);
  }
}

function successor(gone){
  const visible = modeIndexes().filter(i => !gone(S.tracks[i]));
  const at = visible.find(i => i > S.cur) ?? visible.findLast(i => i < S.cur);
  if (at !== undefined) return S.tracks[at];
  return S.tracks.find(t => inMode(t) && !gone(t)) || null;
}

function selectAfterRemoval(next){
  const i = next ? S.tracks.indexOf(next) : -1;
  if (i >= 0) return select(i);
  setPlay(false);
  S.cur = -1;
  S.pos = 0;
  markCurrent();
  emit("track:changed");
  emit("state:dirty");
}

export function removeRow(r){
  if (plist.inert) return;
  const removed = r._t;
  const wasCur = r.classList.contains("cur");
  const next = wasCur ? successor(t => t === removed) : null;
  r.remove();
  commitOrder();
  buildFolders();
  applyFilter();
  refreshEmpty();
  if (!S.tracks.length) blankOut();
  else if (wasCur) selectAfterRemoval(next);
  releaseTrack(removed);
}

export function removeFolder(name){
  if (!name) return;
  if (plist.inert) return;
  const removed = S.tracks.filter(t => t.folder === name);
  const wasCur = !!(track() && track().folder === name);
  const next = wasCur ? successor(t => t.folder === name) : null;
  rows.filter(r => r._t.folder === name).forEach(r => r.remove());
  commitOrder();
  S.folderOrder = S.folderOrder.filter(n => n !== name);
  if (S.folder === name) S.folder = "";
  buildFolders();
  applyFilter();
  refreshEmpty();
  if (!S.tracks.length) blankOut();
  else if (wasCur) selectAfterRemoval(next);
  removed.forEach(releaseTrack);
}

export function countInFolder(name){
  return S.tracks.filter(t => t.folder === name).length;
}

export function clearList(){
  listBuild++;
  plist.inert = false;
  const removed = S.tracks.slice();
  plist.replaceChildren();
  rows = [];
  S.tracks = [];
  buildFolders();
  refreshEmpty();
  blankOut();
  removed.forEach(releaseTrack);
}

function refreshEmpty(){
  const n = S.tracks.filter(inMode).length;
  plEmpty.classList.toggle("on", n === 0);
  plEmpty.textContent = S.tracks.length === 0
    ? "No tracks — add files or a folder"
    : (S.tv ? "No videos in the library" : "No music in the library");
}

function blankOut(){
  setPlay(false);
  S.cur = 0;
  S.pos = 0;
  emit("track:changed");
  emit("list:changed");
  emit("state:dirty");
}

const VERSION = 2;

const MAX_SAVED_BYTES=6*1024*1024;
const savedBytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;
function capacityMessage(){window.alert("The library reached its safe size limit. Some items were not added. Remove unused entries before importing more.");}
function savedTrack(t){return {title:t.title,artist:t.artist,album:t.album,dur:t.dur,durText:t.durText,path:t.path,folder:t.folder,kind:t.kind,fmt:t.fmt,rate:t.rate,bitrate:t.bitrate,fav:t.fav,coverPath:t.coverPath||null,level:Number.isFinite(t.levelDb)?t.levelDb:null,levelV:Number.isFinite(t.levelDb)&&!t.levelStale?LEVEL_VERSION:null};}
function snapshot(){
  const current = S.tracks[S.cur];
  const savedIndex = S.tracks.filter(t => t.path).indexOf(current);
  const viewingVideo =
  S.tv &&
  !S.tvList &&
  !S.rdList &&
  current &&
  current.kind === "video";

  return {
    v       : VERSION,
    cur     : Math.max(0, savedIndex),
    pos     : savedIndex >= 0 ? S.pos : 0,
    volume  : S.volume,
    bright  : S.bright,
    eq      : S.eq.slice(),
    preset  : S.preset,
    accent  : S.accent,
    shuffle : S.shuffle,
    blend   : S.blend,
    level   : S.level,
    repeat  : S.repeat,
    tv      : S.tv,
    curCh   : S.curCh,

    lastVideoPath: viewingVideo
    ? (current.path || "")
    : S.lastVideoPath,

    lastVideoPos: viewingVideo
    ? S.pos
    : S.lastVideoPos,

    lastVideoPlaying: viewingVideo
    ? S.playing
    : S.lastVideoPlaying,

    lastAudioPath: S.lastAudioPath,
    lastAudioPos : S.lastAudioPos,
    lyricsMode  : S.lyricsMode,
    eqCollapsed : S.eqCollapsed,
    folder  : S.folder,
    folderOrder : Array.isArray(S.folderOrder) ? S.folderOrder.slice() : [],
    favOnly : S.favOnly,
    chFavOnly : S.chFavOnly,
    channels : S.channels.map(c => ({ name:c.name, group:c.group, logo:c.logo, url:c.url, fav:c.fav, src:c.src || "" })),
    chGroup  : S.chGroup,
    radioFavs : S.radioFavs.slice(),
    rdFavOnly : S.rdFavOnly,
    meter     : S.meter,
    playUrls  : Object.fromEntries(Object.entries(S.playUrls || {}).slice(-MAX_PLAY_URLS)),
    rdCountry : S.rdCountry,
    rdState   : S.rdState,
    rdTag     : S.rdTag,

    emptyLibrary: S.tracks.length === 0,

    tracks: S.tracks.filter(t=>t.path).map(savedTrack)
  };
}

let saveIdle = 0;
let saveRunning = null;
let saveAgain = false;

function persist(){
  saveAgain = true;
  if (!saveRunning) {
    saveRunning = (async () => {
      let ok = true;
      while (saveAgain) {
        saveAgain = false;
        ok = await saveState(snapshot());
        if (!ok) console.error("[state] Settings could not be saved");
      }
      return ok;
    })().finally(() => { saveRunning = null; });
  }
  return saveRunning;
}

function queueSnapshot(){
  const run = () => {
    saveIdle = 0;
    persist();
  };
  if (typeof requestIdleCallback === "function"){
    if (saveIdle) cancelIdleCallback(saveIdle);
    saveIdle = requestIdleCallback(run, { timeout: 2000 });
  } else {
    if (saveIdle) clearTimeout(saveIdle);
    saveIdle = setTimeout(run, 0);
  }
}

const flush = debounce(queueSnapshot, 800);

export function initPersist(){
  on("state:dirty", flush);
  if (NATIVE && window.KHX.onBeforeClose) window.KHX.onBeforeClose(async () => {
    await powerOff();
    return persist();
  });

  addEventListener("beforeunload", () => {
    if (saveIdle){
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(saveIdle);
      else clearTimeout(saveIdle);
      saveIdle = 0;
    }
    persist();
  });
}

export async function restoreState(){
  const d = await loadState();
  if (!d || typeof d !== "object") return false;

  const num = (v, def) => (typeof v === "number" && isFinite(v) ? v : def);

  S.volume = Math.max(0, Math.min(1, num(d.volume, S.volume)));
  S.bright = Math.max(0, Math.min(1, num(d.bright, S.bright)));

  if (Array.isArray(d.eq) && d.eq.length === S.eq.length){
    S.eq = d.eq.map(v => Math.max(0, Math.min(1, num(v, .5))));
  }

  applyAccent(d.accent);

  const matching = Object.keys(PRESETS).find(name =>
    PRESETS[name].every((v, i) => Math.abs(v - S.eq[i]) < 1e-6));
  S.preset = (
    d.preset &&
    (Object.hasOwn(PRESETS, d.preset) || d.preset === "CUSTOM")
  ) ? d.preset : (matching || "CUSTOM");

  S.shuffle = !!d.shuffle;
  S.repeat = !!d.repeat;
  S.blend = ["off", "gapless", "3", "6", "10"].includes(d.blend) ? d.blend : "off";
  S.level = !!d.level;

  const sameVer = d.v === VERSION;

  S.tv = sameVer ? !!d.tv : false;
  S.lyricsMode = sameVer ? !!d.lyricsMode : false;
  S.eqCollapsed = sameVer ? !!d.eqCollapsed : true;

  S.folder = typeof d.folder === "string"
  ? d.folder
  : "";

  S.folderOrder = Array.isArray(d.folderOrder)
  ? d.folderOrder.filter(x => typeof x === "string")
  : [];

  S.channels = Array.isArray(d.channels)
  ? d.channels.filter(c => c && typeof c.name === "string" && webUrl(c.url))
      .map(c => ({ ...c, name: c.name.trim() || c.name, url: webUrl(c.url), group: typeof c.group === "string" ? c.group.trim() : "", logo: webUrl(c.logo) }))
  : [];

  S.curCh = (
    Number.isInteger(d.curCh) &&
    d.curCh >= 0 &&
    d.curCh < S.channels.length
  ) ? d.curCh : -1;

  S.lastVideoPath = typeof d.lastVideoPath === "string"
  ? d.lastVideoPath
  : "";

  S.lastVideoPos = Math.max(
    0,
    Math.min(.999, num(d.lastVideoPos, 0))
  );

  S.lastVideoPlaying = !!d.lastVideoPlaying;

  S.lastAudioPath = typeof d.lastAudioPath === "string" ? d.lastAudioPath : "";
  S.lastAudioPos = Math.max(0, Math.min(.999, num(d.lastAudioPos, 0)));

  S.chGroup = typeof d.chGroup === "string"
  ? d.chGroup
  : "";

  S.favOnly = !!d.favOnly;
  S.chFavOnly = !!d.chFavOnly;

  S.radioFavs = Array.isArray(d.radioFavs)
  ? d.radioFavs.map(station).filter(Boolean)
  : [];

  S.rdFavOnly = !!d.rdFavOnly;

  S.meter = d.meter === "bars"
  ? "bars"
  : "spec";

  S.playUrls = Object.create(null);

  if (d.playUrls && typeof d.playUrls === "object"){
    for(const [k,v] of Object.entries(d.playUrls).slice(-MAX_PLAY_URLS))if(v)rememberUrl(S.playUrls,k,v.u,v.p);
  }

  S.rdCountry = typeof d.rdCountry === "string"
  ? d.rdCountry
  : "";

  S.rdState = typeof d.rdState === "string"
  ? d.rdState
  : "";

  S.rdTag = typeof d.rdTag === "string"
  ? d.rdTag
  : "";

  if (Array.isArray(d.tracks) && (d.tracks.length || d.emptyLibrary === true)){
    S.tracks = d.tracks.filter(t => t && typeof t === "object" && typeof t.path === "string").map(t => makeTrack({
      ...t,
      url: fileUrl(t.path)
    }));

    S.cur = S.tracks.length
      ? Math.min(Math.max(0, Math.trunc(num(d.cur, 0))), S.tracks.length - 1)
      : 0;

    S.pos = Math.min(
      Math.max(0, num(d.pos, 0)),
                     .999
    );

    return true;
  }

  return false;
}

let chlist, chstrip, chSearch, btnChFav, chEmpty, chPrev, chNext;
export let chRows = [];

export function resumeLast(mode){
  if (mode === "tv"){
    let i = S.curCh;

    if (!Number.isInteger(i) || i < 0 || i >= S.channels.length){
      i = S.channels.length ? 0 : -1;
    }

    if (i >= 0){
      selectChannel(i);
    } else {
      stopStream();
    }
    return;
  }

  if (mode === "radio"){
    const i = S.curRadio;
    if (Number.isInteger(i) && i >= 0 && i < S.radios.length){
      selectStation(i);
    }
  }
}

export function initChannels(){
  chlist   = $("#chlist");
  chstrip  = $("#chstrip");
  chSearch = $("#chSearch");
  btnChFav = $("#btnChFav");
  chEmpty  = $("#chEmpty");
  chPrev   = $("#chPrev");
  chNext   = $("#chNext");

  const searchChannels = debounce(() => filterChannels(), 80);
  chSearch.oninput = () => { S.chQuery = chSearch.value; searchChannels(); };
  chPrev.onclick = () => chstrip.scrollBy({ left: -160, behavior: "smooth" });
  chNext.onclick = () => chstrip.scrollBy({ left:  160, behavior: "smooth" });

  channelSorted = makeSortable(chlist, commitChannelOrder);
  on("stream:failed", onStreamFailed);
  $("#btnAddM3u").onclick = addM3u;
  $("#btnAddCh").onclick  = () => emit("channel:new");
  btnChFav.onclick = () => {
    S.chFavOnly = !S.chFavOnly;
    btnChFav.classList.toggle("act", S.chFavOnly);
    filterChannels();
    emit("state:dirty");
  };
  buildChannels();
}

function chRowHtml(c, i){
  return '<span class="n"><i class="led"></i><b class="num">' +
           String(i + 1).padStart(2, "0") + '</b></span>' +
         '<span class="t">' + esc(c.name)  + '</span>' +
         '<span class="a">' + esc(c.group || "") + '</span>' +
         '<span class="d"></span>' +
         '<span class="vu"><i></i><i></i><i></i><i></i></span>' +
         '<span class="fav"></span>';
}

function addChRow(c, i, parent = chlist){
  const r = document.createElement("div");
  r.className = "row" + (i === S.curCh ? " cur" : "");
  r._c = c;
  r.innerHTML = chRowHtml(c, i);
  const fav = r.querySelector(".fav");
  fav.innerHTML = '<svg class="hi"><use href="#ico-heart"/></svg>';
  fav.classList.toggle("on", !!c.fav);
  fav.addEventListener("pointerdown", e => e.stopPropagation());
  fav.addEventListener("click", e => {
    e.stopPropagation();
    e.preventDefault();
    toggleChFav(r);
  });
  r.onclick = e => {
    if (channelSorted()) return;
    if (e.target.closest(".fav")) return;
    selectChannel(chRows.indexOf(r));
  };
  parent.appendChild(r);
  chRows.push(r);
}

let channelBuild = 0;
export async function buildChannels(){
  if (!chlist) return;
  const generation = ++channelBuild;
  chRows = [];
  chlist.replaceChildren();
  chlist.inert = true;
  for (let start = 0; start < S.channels.length; start += 100) {
    if (generation !== channelBuild) return;
    const frag = document.createDocumentFragment();
    const end = Math.min(start + 100, S.channels.length);
    for (let i = start; i < end; i++) addChRow(S.channels[i], i, frag);
    chlist.appendChild(frag);
    if (end < S.channels.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (generation !== channelBuild) return;
  chlist.inert = false;
  chEmpty.classList.toggle("on", S.channels.length === 0);
  buildGroups();
  filterChannels();
  syncChFav();
}

const NO_SIGNAL = "This channel could not be opened";

function markChannelDead(r, dead){
  if (!r) return;
  r.classList.toggle("dead", dead);
  if (dead) r.title = NO_SIGNAL;
  else { r.removeAttribute("title"); delete r.dataset.tip; }
}

function onStreamFailed(){
  if (!S.tvList || !S.channels[S.curCh]) return;
  const c = S.channels[S.curCh];
  markChannelDead(chRows[S.curCh], true);
  emit("now:set", { name: c.name, where: c.group || "", fmt: "NO SIGNAL", br: 0 });
}

export function selectChannel(i){
  if (i < 0 || i >= S.channels.length) return;
  S.curCh = i;
  markChannelDead(chRows[i], false);
  chRows.forEach((r, k) => r.classList.toggle("cur", k === i));
  syncChFav();
  emit("cover:set", S.channels[i].logo || "");
  emit("now:set", {
    name: S.channels[i].name,
    where: S.channels[i].group || "",
    fmt: "STREAM",
    br: 0
  });
  playStream(S.channels[i].url);
  emit("state:dirty");
}

function toggleChFav(r){
  r._c.fav = !r._c.fav;
  r.querySelector(".fav").classList.toggle("on", r._c.fav);
  if (S.chFavOnly) filterChannels();
  emit("state:dirty");
}
function syncChFav(){
  btnChFav.classList.toggle("act", S.chFavOnly);
}

function chChip(label, value){
  const wrap = document.createElement("div");
  wrap.className = "tgroup chipwrap";
  const face = document.createElement("div");
  face.className = "tface";
  const b = document.createElement("button");
  b.className = "cap fchip" + (value === S.chGroup ? " sel" : "");
  b.textContent = label;
  langOf(b);
  b.title = label;
  b.onclick = () => {
    S.chGroup = value;
    [...chstrip.children].forEach(c => {
      const inner = c.querySelector(".fchip");
      if (inner) inner.classList.toggle("sel", c === wrap);
    });
    filterChannels();
    emit("state:dirty");
  };
  face.appendChild(b); wrap.appendChild(face); chstrip.appendChild(wrap);
}

function buildGroups(){
  const names = [...new Set(S.channels.map(c => c.group).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "tr"));
  if (S.chGroup && !names.includes(S.chGroup)) S.chGroup = "";
  chstrip.innerHTML = "";
  chChip("ALL CHANNELS", "");
  names.forEach(n => chChip(n, n));
}

function commitChannelOrder(){
  chRows = $$(".row", chlist);
  S.channels = chRows.map(r => r._c);
  S.curCh = chRows.findIndex(r => r.classList.contains("cur"));
  renumber(chRows);
  emit("list:changed");
  emit("state:dirty");
}

function commitStationOrder(){
  rdRows = $$(".row", rdlist);
  S.radios = rdRows.map(r => r._s);
  renumber(rdRows);
  const favs = S.radios.map(st => S.radioFavs.find(f => sameStation(f, st))).filter(Boolean);
  const slots = favs.map(f => S.radioFavs.indexOf(f)).sort((x, y) => x - y);
  slots.forEach((slot, k) => { S.radioFavs[slot] = favs[k]; });
  syncActiveRadio();
  emit("state:dirty");
}

export function filterChannels(){
  const q = fold(S.chQuery.trim());
  chRows.forEach(r => {
    const c = r._c;
    const okQ = !q || fold(c.name + " " + (c.group || "")).includes(q);
    const okG = !S.chGroup || c.group === S.chGroup;
    const okV = !S.chFavOnly || c.fav;
    r.style.display = okQ && okG && okV ? "" : "none";
  });
}

function m3uPath(value){
  if (typeof value !== "string") return "";
  if (value.startsWith("/")) return value;
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(value)){
    return value.replace(/\\/g, "/");
  }
  return "";
}

function sourceKey(value){
  if (typeof value !== "string") return "";
  return m3uPath(value) || value.trim();
}

export function addChannels(list, src){
  if (!Array.isArray(list) || !list.length) return;

  const sourceOf = value =>
  m3uPath(value) || (typeof value === "string" ? value : "");
  const source = sourceOf(src);
  const key = (url, origin) => JSON.stringify([origin, url]);
  const known = new Set(
    S.channels.map(c => key(webUrl(c.url), sourceOf(c.src)))
  );

  let bytes = savedBytes(snapshot());
  let limited = false;

  for (const raw of list){
    if (!raw) continue;
    const url = webUrl(raw.url);
    const id = key(url, source);
    if (!url || known.has(id)) continue;

    const c = {
      name: typeof raw.name === "string" ? raw.name.trim().slice(0, 4096) || "CHANNEL" : "CHANNEL",
      group: typeof raw.group === "string" ? raw.group.trim().slice(0, 4096) : "",
      logo: webUrl(raw.logo),
      url,
      fav: !!raw.fav,
      src: source
    };

    const size = savedBytes(c) + 1;
    if (S.channels.length >= 10000 || bytes + size > MAX_SAVED_BYTES){
      limited = true;
      continue;
    }

    bytes += size;
    known.add(id);
    S.channels.push(c);
  }

  if (limited) capacityMessage();
  buildChannels();
  emit("list:changed");
  emit("state:dirty");
}

async function addM3u(){
  const path = await pickM3u();
  if (!path) return;
  addChannels(await readM3u(path), path);
}

export function channelSource(i){
  return sourceKey(S.channels[i]?.src);
}

export function removeChannelSource(src){
  const source = sourceKey(src);
  if (!source) return 0;

  const current = S.channels[S.curCh] || null;
  const rest = S.channels.filter(c => sourceKey(c.src) !== source);
  if (rest.length === S.channels.length) return 0;

  const removed = S.channels.length - rest.length;
  S.channels = rest;

  const nextCurrent = current ? S.channels.indexOf(current) : -1;
  if (current && nextCurrent < 0 && S.tvList){
    stopStream();
    emit("now:clear");
  }
  S.curCh = nextCurrent;

  buildChannels();
  emit("list:changed");
  emit("state:dirty");
  return removed;
}

export function removeChannel(i){
  const c = S.channels[i];
  if (!c) return false;
  const current = S.channels[S.curCh] || null;
  S.channels.splice(i, 1);
  if (current === c && S.tvList){
    stopStream();
    emit("now:clear");
  }
  S.curCh = current && current !== c ? S.channels.indexOf(current) : -1;
  buildChannels();
  emit("list:changed");
  emit("state:dirty");
  return true;
}

export function clearChannels(){
  if (!S.channels.length) return 0;
  const n = S.channels.length;

  if (S.tvList){
    stopStream();
    emit("now:clear");
  }

  S.channels = [];
  S.curCh = -1;
  S.chGroup = "";
  buildChannels();
  emit("list:changed");
  emit("state:dirty");
  return n;
}

export function countInSource(src){
  const source = sourceKey(src);
  if (!source) return 0;
  return S.channels.filter(c => sourceKey(c.src) === source).length;
}
export function stepChannel(d){
  if (!S.channels.length) return;
  const vis = chRows.filter(r => r.style.display !== "none");
  if (!vis.length) return;
  const here = vis.indexOf(chRows[S.curCh]);
  if (here < 0){ selectChannel(chRows.indexOf(vis[0])); return; }
  const next = vis[(here + d + vis.length) % vis.length] || vis[0];
  selectChannel(chRows.indexOf(next));
}

let rdlist, rdSearch, rdEmpty, rdInfo, btnRdFav, rdCountryBtn, rdStateBtn, rdTagBtn;
let rdRetry = 0, rdBusy = false;
let pick, pickList, pickSearch, pickItems = [], pickPick = null;
export let rdRows = [];
let rdTimer = null, rdToken = 0;

export function initRadio(){
  rdlist       = $("#rdlist");
  rdSearch     = $("#rdSearch");
  rdEmpty      = $("#rdEmpty");
  rdInfo       = $("#rdInfo");
  btnRdFav     = $("#btnRdFav");
  rdCountryBtn = $("#rdCountry");
  rdStateBtn   = $("#rdState");
  rdTagBtn     = $("#rdTag");
  pick         = $("#pick");
  pickList     = $("#pickList");
  pickSearch   = $("#pickSearch");

  const filterRadio = debounce(() => filterStations(), 80);
  rdSearch.oninput = () => {
    S.rdQuery = rdSearch.value;
    filterRadio();
    if (S.rdFavOnly) return;
    clearTimeout(rdTimer);
    rdTimer = setTimeout(searchStations, 400);
  };
  rdCountryBtn.onclick = openCountries;
  rdStateBtn.onclick   = openStates;
  rdTagBtn.onclick     = openTags;
  btnRdFav.onclick = () => {
    S.rdFavOnly = !S.rdFavOnly;
    btnRdFav.classList.toggle("act", S.rdFavOnly);
    if (S.rdFavOnly) showFavourites(); else searchStations();
    emit("state:dirty");
  };
  const searchPick = debounce(() => filterPick(pickSearch.value), 80);
  pickSearch.oninput = searchPick;
  addEventListener("pointerdown", e => {
    if (!e.target.closest("#pick") && !e.target.closest(".rdpick")) pick.classList.remove("on");
  }, true);

  stationSorted = makeSortable(rdlist, commitStationOrder);
  rdlist.addEventListener("scroll", () => {
    if (rdlist.scrollTop + rdlist.clientHeight > rdlist.scrollHeight - 120) loadMore();
  });

  [videoElement(), radioElement()].forEach(m => {
    if (m) ["error", "ended", "stalled"].forEach(ev => m.addEventListener(ev, onDrop));
  });

  radioCfg();

  labelPickers();
  syncRdFav();
  if (S.radios.length){
    renderStations(S.radios);
  } else if (S.rdFavOnly){
    showFavourites();
  } else if (S.rdCountry || S.rdState || S.rdTag || S.rdQuery.trim()){
    searchStations();
  }
}

let rdServers = null;
let rdCfg = null;
let maxRetry = RADIO_DEFAULTS.retries;

export async function radioCfg(){
  if (rdCfg) return rdCfg;
  const d = RADIO_DEFAULTS;
  let saved = null;
  try { saved = await loadRadioConfig(); } catch (e){ saved = null; }

  const arr = (v, def) => {
    const clean = Array.isArray(v) ? v.map(webUrl).filter(Boolean).slice(0, 8) : [];
    return clean.length ? clean : def.slice();
  };
  const oldMirrors = new Set([
    "https://all.api.radio-browser.info/json/servers",
    "https://api.radio-browser.info/json/servers"
  ]);
  const oldSeeds = new Set([
    "https://nl1.api.radio-browser.info",
    "https://fi1.api.radio-browser.info",
    "https://api.radio-browser.info"
  ]);
  const urls = (preferred, savedUrls, blocked) => [...new Set([
    ...preferred,
    ...arr(savedUrls, [])
  ].map(x => x.trim().replace(/\/+$/, "")))].filter(x => x && !blocked.has(x));
  const num = (v, def) => (typeof v === "number" && isFinite(v) && v > 0) ? v : def;

  rdCfg = {
    mirrors : urls(d.mirrors, saved && saved.mirrors, oldMirrors),
    seed    : urls(d.seed, saved && saved.seed, oldSeeds),
    limit   : Math.min(500, Math.round(num(saved && saved.limit, d.limit))),
    retries : Math.min(10, Math.round(num(saved && saved.retries, d.retries))),
    cacheDays: Math.min(30,num(saved && saved.cacheDays,d.cacheDays)),
    strong  : Math.min(8,num(saved && saved.strong,d.strong)),
    msStrong: Math.min(15000, num(saved && saved.msStrong, d.msStrong)),
    msWeak  : Math.min(15000, num(saved && saved.msWeak, d.msWeak)),
    probe   : (saved && typeof saved.probe === "boolean") ? saved.probe : d.probe,
    eq      : (saved && typeof saved.eq === "boolean") ? saved.eq : d.eq
  };
  maxRetry = rdCfg.retries;
  setRadioEq(rdCfg.eq);

  const eksik = !saved || typeof saved !== "object" ||
                Object.keys(rdCfg).some(k => !(k in saved)) ||
                JSON.stringify(saved.mirrors) !== JSON.stringify(rdCfg.mirrors) ||
                JSON.stringify(saved.seed) !== JSON.stringify(rdCfg.seed);
  if (eksik) saveRadioConfig(rdCfg);
  return rdCfg;
}

let rdCache=null,rdCacheLoading=null,cacheWriting=null,cacheDirty=false;
const cacheJobs=new Map();
async function cacheStore(){
 if(rdCache)return rdCache;
 if(!rdCacheLoading)rdCacheLoading=(async()=>{
  let raw=null;try{raw=await loadRadioCache();}catch(_){}
  rdCache=trimRadioCache(raw);if(raw)flushCache();return rdCache;
 })().finally(()=>{rdCacheLoading=null;});
 return rdCacheLoading;
}
async function persistCache(){
 cacheDirty=true;
 if(!cacheWriting)cacheWriting=(async()=>{
  while(cacheDirty&&rdCache){cacheDirty=false;rdCache=trimRadioCache(rdCache);await saveRadioCache(rdCache);}
 })().finally(()=>{cacheWriting=null;});
 return cacheWriting;
}
const flushCache=debounce(()=>{persistCache().catch(()=>{});},800);
async function cached(key,build){
 const cfg=await radioCfg(),store=await cacheStore(),slot=store[key];
 const have=slot&&Array.isArray(slot.items)&&slot.items.length;
 if(have&&Date.now()-slot.t<cfg.cacheDays*86400000)return slot.items;
 if(cacheJobs.has(key))return cacheJobs.get(key);
 if(cacheJobs.size>=4)return have?slot.items:[];
 const job=(async()=>{
  let built;try{built=await build();}catch(_){}
  if(Array.isArray(built)&&built.length){
   const clean=trimRadioCache({[key]:{t:Date.now(),items:built}});
   rdCache=trimRadioCache({...rdCache,...clean});flushCache();return clean[key]?.items||[];
  }
  return have?slot.items:[];
 })().finally(()=>cacheJobs.delete(key));
 cacheJobs.set(key,job);return job;
}

async function getJson(url,signal){
  if(signal?.aborted)return null;
  const viaProxy = NATIVE ? proxyUrlSync(url) : "";
  const order = viaProxy ? [viaProxy] : [url];

  for (const u of order){
    const how = u === viaProxy ? "proxy" : "direct";
    try {
      return JSON.parse(await fetchLimited(u,{signal}));
    } catch (e){
      if(signal?.aborted)return null;
      console.warn("[radio] " + how + " failed: " + (e && e.message) + " " + url);
    }
  }
  return null;
}

let serverJob=null;
async function ensureServers(){
 if(rdServers)return rdServers;
 if(!serverJob)serverJob=discoverServers().finally(()=>{serverJob=null;});
 return serverJob;
}
async function discoverServers(){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 try {
  if (rdServers) return rdServers;
  const cfg = await radioCfg();
  let names = [];

  let discovered = false;
  for (const src of cfg.mirrors){
    const list = await getJson(src,controller.signal);
    if(controller.signal.aborted)break;
    if (Array.isArray(list) && list.length){
      names = [...new Set(list.map(x => x && x.name).filter(Boolean))]
        .filter(n=>typeof n==="string"&&/^[a-z0-9.-]+$/i.test(n)).slice(0,8).map(n=>"https://"+n);
      if (names.length){ discovered = true; break; }
    }
  }

  if (!names.length){
    console.info("[radio] mirror list unavailable, using seeds");
    names = cfg.seed.slice();
  }
  if (discovered){
    for (let i = names.length - 1; i > 0; i--){
      const j = Math.floor(Math.random() * (i + 1));
      [names[i], names[j]] = [names[j], names[i]];
    }
  }
  rdServers = names;
  return rdServers;
 }finally{clearTimeout(timer);}
}

async function api(path,signal){
 const controller=new AbortController(),abort=()=>controller.abort();
 if(signal?.aborted)return [];signal?.addEventListener("abort",abort,{once:true});
 const timer=setTimeout(abort,25000);
 try {
  const servers=await ensureServers();if(controller.signal.aborted)return [];
  const tries = Math.min(servers.length, 5);
  for (let i = 0; i < tries; i++){
    const data = await getJson(servers[i]+"/json"+path,controller.signal);
    if(controller.signal.aborted)return [];
    if (Array.isArray(data)){
      if (i) rdServers = servers.slice(i).concat(servers.slice(0, i));
      return data;
    }
  }

  if (rdServers !== null){
    rdServers = null;
    const again = await ensureServers();
    if (again.length){
      const data = await getJson(again[0]+"/json"+path,controller.signal);
      if(controller.signal.aborted)return [];
      if (Array.isArray(data)) return data;
    }
  }

  console.warn("[radio] all mirrors failed for", path);
  rdInfo.textContent = "SERVER UNREACHABLE";
  return [];
 }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
}

function labelPickers(){
  rdCountryBtn.querySelector("b").textContent = S.rdCountry || "ALL COUNTRIES";
  rdStateBtn.querySelector("b").textContent   = S.rdState   || "ALL REGIONS";
  rdTagBtn.querySelector("b").textContent     = S.rdTag     || "ALL GENRES";
}

function openPick(anchor, items, onChoose){
  pickItems = items;
  pickPick = onChoose;
  pickSearch.value = "";
  filterPick("");
  pick.classList.add("on");
  const r = anchor.getBoundingClientRect(), b = pick.getBoundingClientRect();
  pick.style.left = Math.max(6, Math.min(r.left, innerWidth - b.width - 6)) + "px";
  pick.style.top  = Math.max(6, Math.min(r.bottom + 6, innerHeight - b.height - 6)) + "px";
  setTimeout(() => pickSearch.focus(), 20);
}

function filterPick(q){
  const s = fold(q.trim());
  const frag = document.createDocumentFragment();
  pickItems
    .filter(it => !s || fold(it.label).includes(s))
    .slice(0, 400)
    .forEach(it => {
      const b = document.createElement("button");
      b.className = "pickrow";
      b.innerHTML = '<span>' + esc(it.label) + '</span><b>' + esc(it.count || "") + '</b>';
      b.onclick = () => { pick.classList.remove("on"); pickPick(it); };
      frag.appendChild(b);
    });
  pickList.replaceChildren(frag);
}

async function openCountries(){
  rdInfo.textContent = "LOADING…";
  const items = await cached("countries", async () => {
    const raw = await api("/countries");
    if (!Array.isArray(raw) || !raw.length) return null;
    return raw.filter(c=>c&&typeof c.name==="string")
              .map(c => ({ label: c.name, value: c.name, count: c.stationcount }));
  });
  rdInfo.textContent = "";
  if (!Array.isArray(items) || !items.length){
    rdInfo.textContent = "COUNTRY LIST UNAVAILABLE";
    console.warn("[radio] country list is empty");
    return;
  }
  openPick(rdCountryBtn, [{ label: "ALL COUNTRIES", value: "", count: "" }].concat(items), it => {
    S.rdCountry = it.value;
    S.rdState = "";
    labelPickers();
    searchStations();
    emit("state:dirty");
  });
}

async function openStates(){
  if (!S.rdCountry){ openCountries(); return; }
  rdInfo.textContent = "LOADING…";
  const items = await cached("states:" + S.rdCountry, async () => {
    const raw = await api("/states/" + encodeURIComponent(S.rdCountry) + "/");
    if (!Array.isArray(raw) || !raw.length) return null;
    return raw.filter(x=>x&&typeof x.name==="string")
              .map(x => ({ label: x.name, value: x.name, count: x.stationcount }));
  });
  rdInfo.textContent = "";
  if (!items.length){
    rdInfo.textContent = "NO REGIONS AVAILABLE";
    if (!S.rdState) return;
  }
  openPick(rdStateBtn, [{ label: "ALL REGIONS", value: "", count: "" }].concat(items), it => {
    S.rdState = it.value;
    labelPickers();
    searchStations();
    emit("state:dirty");
  });
}

async function openTags(){
  rdInfo.textContent = "LOADING…";
  const items = await cached("tags", async () => {
    const raw = await api("/tags");
    if (!Array.isArray(raw) || !raw.length) return null;
    return raw.filter(t=>t&&typeof t.name==="string"&&Number.isFinite(t.stationcount)&&t.stationcount>40)
              .sort((a, b) => b.stationcount - a.stationcount)
              .map(t => ({ label: t.name, value: t.name, count: t.stationcount }));
  });
  rdInfo.textContent = "";
  if (!items.length){
    rdInfo.textContent = "GENRE LIST UNAVAILABLE";
    if (!S.rdTag) return;
  }
  openPick(rdTagBtn, [{ label: "ALL GENRES", value: "", count: "" }].concat(items), it => {
    S.rdTag = it.value;
    labelPickers();
    searchStations();
    emit("state:dirty");
  });
}

let searchAbort=null;
let rdOffset = 0, rdQueryStr = "", rdMore = true, rdLoading = false, rdLoadGen = 0;

function rank(list){
  const score = x => {
    let n = 0;
    if (/^https:/i.test(x.url_resolved || x.url || "")) n += 4;
    if (x.hls === 1) n -= 3;
    if (x.lastcheckok === 0) n -= 5;
    if (x.ssl_error === 1) n -= 1;
    if (x.bitrate > 0) n += 1;
    return n;
  };
  return (Array.isArray(list) ? list : []).filter(x => x && typeof x.name === "string" && webUrl(x.url_resolved || x.url))
    .sort((a, b) => score(b) - score(a));
}

export async function loadMore(){
  if(rdLoading||!rdMore||!rdQueryStr||S.rdFavOnly||S.radios.length>=MAX_STATIONS)return;
  rdLoading = true;
  const gen = ++rdLoadGen;
  const token = rdToken;
  const query = rdQueryStr;
  try {
    const cfg = await radioCfg();
    const nextOffset = rdOffset + cfg.limit;
    const more = await api("/stations/search?hidebroken=true&order=clickcount&reverse=true&limit=" +
                           cfg.limit+"&offset="+nextOffset+"&"+query,searchAbort?.signal);
    if (gen !== rdLoadGen || token !== rdToken || query !== rdQueryStr) return;
    if (!more.length){ rdMore = false; return; }
    rdOffset = nextOffset;
    const mapped = rank(more).map(x => ({
      id: x.stationuuid, name: x.name ? x.name.trim() : "STATION",
      country: x.country || "", countryCode: x.countrycode || "", state: x.state || "",
      url: x.url_resolved || x.url, urlAlt: x.url || "",
      codec: x.codec || "", bitrate: x.bitrate || 0,
      favicon: x.favicon || "", homepage: x.homepage || "",
      tags: x.tags || "", language: x.language || "",
      votes: x.votes || 0, clicks: x.clickcount || 0,
      hls: x.hls === 1, online: x.lastcheckok !== 0
    }));
    appendStations(mapped);
  } finally {
    if (gen === rdLoadGen) rdLoading = false;
  }
}

export async function searchStations(){
 searchAbort?.abort();searchAbort=new AbortController();const signal=searchAbort.signal;
  if (S.rdFavOnly){ showFavourites(); return; }
  const my = ++rdToken;
  rdLoadGen++;
  rdLoading = false;
  const q = [];
  if (S.rdCountry) q.push("country=" + encodeURIComponent(S.rdCountry));
  if (S.rdState)   q.push("state="   + encodeURIComponent(S.rdState));
  if (S.rdTag)     q.push("tag="     + encodeURIComponent(S.rdTag));
  if (S.rdQuery.trim()) q.push("name=" + encodeURIComponent(S.rdQuery.trim()));
  if (!q.length){
    rdOffset = 0;
    rdQueryStr = "";
    rdMore = false;
    renderStations([]);
    rdInfo.textContent = "";
    return;
  }

  rdInfo.textContent = "SEARCHING…";
  rdOffset = 0;
  rdMore = true;
  rdQueryStr = q.join("&");
  const cfg = await radioCfg();
  const list = await api("/stations/search?hidebroken=true&order=clickcount&reverse=true&limit=" +
                         cfg.limit+"&offset=0&"+rdQueryStr,signal);
  if (my !== rdToken) return;
  renderStations(rank(list).map(x => ({
    id: x.stationuuid, name: x.name ? x.name.trim() : "STATION",
    country: x.country || "", countryCode: x.countrycode || "", state: x.state || "",
    url: x.url_resolved || x.url, urlAlt: x.url || "",
    codec: x.codec || "", bitrate: x.bitrate || 0,
    favicon: x.favicon || "", homepage: x.homepage || "",
    tags: x.tags || "", language: x.language || "",
    langCodes: x.languagecodes || "", regionCode: x.iso_3166_2 || "",
    votes: x.votes || 0, clicks: x.clickcount || 0, trend: x.clicktrend || 0,
    hls: x.hls === 1, online: x.lastcheckok !== 0,
    sslError: x.ssl_error === 1, checked: x.lastchecktime || "",
    lat: x.geo_lat, lon: x.geo_long
  })));
}

function showFavourites(){
 searchAbort?.abort();
  rdToken++;
  rdLoadGen++;
  rdLoading = false;
  rdQueryStr = "";
  rdMore = false;
  rdInfo.textContent = "";
  renderStations(S.radioFavs.slice());
}

function stationKey(st){ return (st && (st.id || st.url)) || null; }

function syncActiveRadio(){
  S.curRadio = activeRadio
  ? S.radios.findIndex(st => sameStation(st, activeRadio))
  : -1;

  rdRows.forEach(r => {
    r.classList.toggle("cur", !!activeRadio && sameStation(r._s, activeRadio));
  });
}

function renderStations(list){
  const seen = new Set();
  list = list.map(station).filter(st => {
    if (!st || seen.has(stationKey(st))) return false;
    seen.add(stationKey(st));
    return true;
  });

  if (!S.rdFavOnly) list = list.slice(0, MAX_STATIONS);
  S.radios = list;
  rdRows = [];

  const frag = document.createDocumentFragment();
  list.forEach((st, i) => addStationRow(st, i, frag));
  rdlist.replaceChildren(frag);
  syncActiveRadio();

  rdEmpty.classList.toggle("on", list.length === 0);
  if (list.length) rdInfo.textContent = list.length + " STATIONS";
  syncRdFav();
}

function appendStations(list){
  if (!list || !list.length) return;

  const seen = new Set(S.radios.map(stationKey));
  list = list.map(station).filter(st => {
    if (!st || seen.has(stationKey(st))) return false;
    seen.add(stationKey(st));
    return true;
  }).slice(0, MAX_STATIONS - S.radios.length);

  const start = S.radios.length;
  S.radios = S.radios.concat(list);
  if (S.radios.length >= MAX_STATIONS) rdMore = false;

  const frag = document.createDocumentFragment();
  list.forEach((st, i) => addStationRow(st, start + i, frag));
  rdlist.appendChild(frag);
  syncActiveRadio();

  rdEmpty.classList.toggle("on", S.radios.length === 0);
  rdInfo.textContent = S.radios.length +
  (S.radios.length >= MAX_STATIONS
  ? " STATIONS · REFINE SEARCH FOR MORE"
  : " STATIONS");
  syncRdFav();
}

function filterStations(){
  const q = fold(S.rdQuery.trim());
  rdRows.forEach(r => {
    const st = r._s;
    const show = !q || fold(st.name + " " + (st.tags || "")).includes(q) ? "" : "none";
    if (r.style.display !== show) r.style.display = show;
  });
}

function addStationRow(st, i, parent = rdlist){
  {
    const r = document.createElement("div");
    r.className = "row" + (st.online === false ? " dead" : "");
    r._s = st;
    r.innerHTML =
      '<span class="n"><i class="led"></i><b class="num">' + String(i + 1).padStart(2, "0") + '</b></span>' +
      '<span class="t">' + esc(st.name) + '</span>' +
      '<span class="a">' + esc([st.state, st.country].filter(Boolean).join(" · ")) + '</span>' +
      '<span class="d">' + (st.bitrate ? esc(st.bitrate) + "k" : "") + '</span>' +
      '<span class="vu"><i></i><i></i><i></i><i></i></span>' +
      '<span class="fav"></span>';
    const fav = r.querySelector(".fav");
    fav.innerHTML = '<svg class="hi"><use href="#ico-heart"/></svg>';
    fav.classList.toggle("on", isRdFav(st));
    fav.addEventListener("pointerdown", e => e.stopPropagation());
    fav.addEventListener("click", e => {
      e.stopPropagation();
      e.preventDefault();
      toggleRdFav(r);
    });
    r.onclick = e => {
      if (stationSorted()) return;
      if (e.target.closest(".fav")) return;
      selectStation(rdRows.indexOf(r));
    };
    parent.appendChild(r);
    rdRows.push(r);
  }
}

let rdConnect = 0;
let lastChk = null;
let rdRetryTimer = null;

function freqOf(name){
  const m = /(\d{2,3})[.,](\d{1,2})\s*(?:FM|MHZ)\b/i.exec(name || "");
  if (m){
    const v = parseFloat(m[1] + "." + m[2]);
    if (v >= 87 && v <= 108) return v.toFixed(1) + " FM";
  }
  const a = /\b(\d{3,4})\s*(?:AM|KHZ)\b/i.exec(name || "");
  if (a) return a[1] + " AM";
  return "";
}

function titleCase(s){
  return String(s).split(/[,;]/).map(x => x.trim()).filter(Boolean).slice(0, 3)
    .map(upper).join(" · ");
}

function onDrop(){
  if (rdBusy || !S.rdList || !activeRadio) return;
  if (rdRetry >= maxRetry){
    rdInfo.textContent = "STREAM LOST";
    return;
  }

  rdRetry++;
  rdInfo.textContent = "RECONNECTING… " + rdRetry + "/" + maxRetry;
  const st = activeRadio;
  const generation = rdConnect;

  clearTimeout(rdRetryTimer);
  rdRetryTimer = setTimeout(() => {
    rdRetryTimer = null;
    if (generation !== rdConnect || !S.rdList || activeRadio !== st) return;
    startRadio(st);
  }, 1200 * rdRetry);
}

export function stepStation(d){
  if (!S.radios.length) return;
  const vis = rdRows.filter(r => r.style.display !== "none");
  if (!vis.length) return;
  const here = vis.indexOf(rdRows[S.curRadio]);
  if (here < 0){ selectStation(rdRows.indexOf(vis[0])); return; }
  const next = vis[(here + d + vis.length) % vis.length] || vis[0];
  selectStation(rdRows.indexOf(next));
}

function swapScheme(u){
  if (!u) return "";
  if (u.startsWith("http://"))  return "https://" + u.slice(7);
  if (u.startsWith("https://")) return "http://"  + u.slice(8);
  return "";
}

async function resolvePlaylist(u){
  const targets = [];
  const p = await proxyUrl(u);
  if (p) targets.push(p);
  if (!NATIVE) targets.push(u);

  for (const target of targets){
    let text = "";
    try {
      text = await fetchLimited(target, { maxBytes: 1024 * 1024, timeout: 8000 });
    } catch (e){ continue; }

    for (const raw of text.split(/\r?\n/)){
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const m = /^File\d*\s*=\s*(.+)$/i.exec(line);
      const cand = m ? m[1].trim() : line;
      if (/^https?:\/\//i.test(cand)) return cand;
    }
  }
  return "";
}

const MOUNTS = ["/;", "/stream", "/live", "/listen", "/1", "/radio",
                "/stream.mp3", "/;stream.mp3", "/listen.mp3", "/index.html?sid=1"];

function mountGuesses(u){
  const out = [];
  try {
    const url = new URL(u);
    const bare = !url.pathname || url.pathname === "/";
    if (bare){
      for (const m of MOUNTS) out.push(url.origin + m);
    } else if (!/;$/.test(url.pathname)){
      out.push(url.origin + url.pathname + ";");
    }
  } catch (e){}
  return out;
}

async function refreshUrl(st){
  if (!st.id) return "";
  const arr = await api("/stations/byuuid/" + encodeURIComponent(st.id));
  if (Array.isArray(arr) && arr.length){
    const x = arr[0];
    return x.url_resolved || x.url || "";
  }
  return "";
}

export function unproxy(u){
  const m = /^https?:\/\/127\.0\.0\.1:\d+\/\?u=(.+)$/.exec(u || "");
  if (!m) return u || "";
  try { return decodeURIComponent(m[1]); } catch (e){ return u; }
}

const keyOf = st => (st && (st.id || st.url)) || "";

function remember(st, winner){
  const key = keyOf(st);
  if (!key || !winner) return;
  const bare = unproxy(winner);
  rememberUrl(S.playUrls,key,bare,bare!==winner);
  emit("state:dirty");
}

async function candidates(st){
  const seen = new Set();
  const out = [];
  const add = u => {
    if (!webUrl(u)) return;
    if (NATIVE && new URL(u).origin !== location.origin) return;
    if (u && /^https?:\/\//i.test(u) && !seen.has(u)){ seen.add(u); out.push(u); }
  };

  const pair = async u => {
    if (!u) return;
    add(u);
    const p = await proxyUrl(u);
    if (p) add(p);
  };

  const cfg0 = await radioCfg();

  const known = S.playUrls[keyOf(st)];
  if (known && known.u){
    if (known.p){
      const p = await proxyUrl(known.u);
      if (p) add(p);
      add(known.u);
    } else {
      await pair(known.u);
    }
  }

  await pair(st.url);
  await pair(st.urlAlt);

  for (const u of [st.url, st.urlAlt]){
    if (u && /\.(pls|m3u)(\?|$)/i.test(u)){
      const inner = await resolvePlaylist(u);
      if (inner) await pair(inner);
    }
  }

  add(swapScheme(st.url));
  add(swapScheme(st.urlAlt));

  const guesses = mountGuesses(st.url);
  for (const g of guesses) add(g);
  for (const g of guesses.slice(0, 3)){
    const p = await proxyUrl(g);
    if (p) add(p);
  }

  if (cfg0.eq){
    const only = out.filter(u => /^https?:\/\/127\.0\.0\.1:\d+\//.test(u));
    if (only.length) return only.slice(0, 12);
  }
  return out.slice(0, 16);
}

async function checkInfo(st){
  if (!st.id) return null;
  const arr = await api("/checks?stationuuid=" + encodeURIComponent(st.id) + "&limit=1");
  return Array.isArray(arr) && arr.length ? arr[0] : null;
}

function nowInfo(st, chk, live){
  const sr = (live && live.sampling) || (chk && chk.sampling) || 0;
  const ch = (live && live.channels) || 0;
  const hz = sr ? (sr / 1000).toFixed(1).replace(".0", "") + " kHz" +
                  (ch === 2 ? " · STEREO" : ch === 1 ? " · MONO" : "") : "";

  const codec = (live && live.codec) || (chk && chk.codec) || st.codec || "";

  return {
    name: st.name,
    freq: freqOf(st.name) || freqOf(st.tags),
    where: [st.state, st.country].filter(Boolean).join(" · "),
    local: titleCase(st.state) || titleCase(st.country) || "",
    fmt: (codec ? codec.toUpperCase() : "STREAM") + (st.hls ? " · HLS" : ""),
    rate: hz,
    lang: titleCase(st.language),
    tags: titleCase(st.tags),
    server: (live && live.server) || (chk && chk.server_software) || "",
    votes: st.votes || 0,
    clicks: st.clicks || 0,
    br: (live && live.bitrate) || (chk && chk.bitrate) || st.bitrate || 0,
    measured: !!(live && live.ok)
  };
}

let pickTimer = null;
let activeRadio = null;
let stoppedRadio = null;

export function selectStation(i){
  startRadio(S.radios[i]);
}

function startRadio(st){
  if (!st) return;

  clearTimeout(pickTimer);
  clearTimeout(rdRetryTimer);
  pickTimer = null;
  rdRetryTimer = null;
  const generation = ++rdConnect;
  cancelStream();

  activeRadio = st;
  rdBusy = true;
  syncActiveRadio();
  rdRows.forEach(r => r.classList.remove("dead"));
  syncRdFav();
  rdInfo.textContent = "…";

  pickTimer = setTimeout(() => {
    pickTimer = null;
    if (generation !== rdConnect || !S.rdList || activeRadio !== st) return;
    connectStation(st);
  }, 260);
}

async function connectStation(st){
  if (!st || !S.rdList || activeRadio !== st) return;
  const my = ++rdConnect;
  const current = () =>
  my === rdConnect && S.rdList && activeRadio === st;

  syncActiveRadio();
  emit("cover:set", st.favicon || "");
  lastChk = null;
  emit("now:set", nowInfo(st, null));
  checkInfo(st).then(chk => {
    if (chk && current()){
      lastChk = chk;
      emit("now:set", nowInfo(st, chk));
    }
  });
  emit("state:dirty");

  rdBusy = true;
  try {
    const cfg = await radioCfg();
    if (!current()) return;

    const run = async urls => {
      for (let k = 0; k < urls.length; k++){
        if (!current()) return "";
        const url = urls[k];
        rdInfo.textContent = "CONNECTING…" +
        (k ? " " + (k + 1) + "/" + urls.length : "");

        if (cfg.probe && k >= 2){
          const alive = await probeStream(unproxy(url));
          if (!current()) return "";
          if (alive === false) continue;
        }

        const ok = await tryStream(
          url,
          k < cfg.strong ? cfg.msStrong : cfg.msWeak
        );

        if (!current()) return "";
        if (ok) return url;
      }
      return "";
    };

    let winner = await run(await candidates(st));
    if (!current()) return;

    if (!winner){
      rdInfo.textContent = "REFRESHING…";
      const fresh = await refreshUrl(st);
      if (!current()) return;

      if (fresh && fresh !== st.url){
        st.urlAlt = st.url;
        st.url = fresh;
        winner = await run(await candidates(st));
        if (!current()) return;
      }
    }

    if (!winner){
      rdInfo.textContent = "STREAM UNAVAILABLE";
      rdRows.forEach(r => {
        if (sameStation(r._s, st)) r.classList.add("dead");
      });
        return;
    }

    st.playUrl = winner;
    remember(st, winner);

    streamInfo(unproxy(winner)).then(live => {
      if (live && current()){
        emit("now:set", nowInfo(st, lastChk, live));
      }
    });

    rdRetry = 0;
    clearTimeout(rdRetryTimer);
    rdRetryTimer = null;
    rdInfo.textContent = (st.codec ? st.codec.toUpperCase() + " · " : "") +
    (st.bitrate ? st.bitrate + "k" : "PLAYING");
  } catch (e){
    console.warn("[radio] connect failed:", e);
    if (current()) rdInfo.textContent = "STREAM UNAVAILABLE";
  } finally {
    if (current()) rdBusy = false;
  }
}

on("radio:stop", haltRadio);

on("radio:resume", () => {
  if (!S.rdList) return;
  const st = activeRadio || S.radios[S.curRadio] || stoppedRadio;
  if (st) startRadio(st);
});

function sameStation(a, b){
  if (!a || !b) return false;
  if (a.id && b.id) return a.id === b.id;
  return !!(a.url && b.url && a.url === b.url);
}

const isRdFav = st => S.radioFavs.some(f => sameStation(f, st));

function toggleRdFav(r){
  const st = r && r._s;
  if (!st) return;

  if (isRdFav(st)) S.radioFavs = S.radioFavs.filter(f => !sameStation(f, st));
  else {const clean=station(st);if(!clean)return;
   if(S.radioFavs.length>=MAX_STATIONS||savedBytes(snapshot())+savedBytes(clean)>MAX_SAVED_BYTES){capacityMessage();return;}
   S.radioFavs.push(clean);
  }

  const on = isRdFav(st);
  rdRows.forEach(row => {
    if (row === r || sameStation(row._s, st)){
      const h = row.querySelector(".fav");
      if (h) h.classList.toggle("on", on);
    }
  });

  syncRdFav();
  emit("state:dirty");
}

function syncRdFav(){
  btnRdFav.classList.toggle("act", S.rdFavOnly);
}

export function haltRadio(){
  if (activeRadio) stoppedRadio = activeRadio;

  clearTimeout(pickTimer);
  clearTimeout(rdRetryTimer);
  pickTimer = null;
  rdRetryTimer = null;
  rdConnect++;
  activeRadio = null;
  rdRetry = 0;
  rdBusy = false;
  cancelStream();

  S.curRadio = -1;
  rdRows.forEach(r => r.classList.remove("cur"));
  if (rdInfo) rdInfo.textContent = "";
}

export function haltChannels(){
  stopStream();

  S.curCh = -1;
  if (chRows) chRows.forEach(r => r.classList.remove("cur"));
  if (chEmpty) chEmpty.classList.toggle("on", S.channels.length === 0);

  emit("now:clear");
  emit("cover:set", "");
}
