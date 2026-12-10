
import { $, $$, on } from "./core.js";


let ctx = null, bus = null, room = null, noiseBuf = null;

function impulse(c, seconds, decay){
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++){
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function wire(c){
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 3.5;
  comp.attack.value = .002; comp.release.value = .2;
  const master = c.createGain(); master.gain.value = .85;
  comp.connect(master); master.connect(c.destination);

  bus = c.createGain(); bus.connect(comp);
  room = c.createConvolver(); room.buffer = impulse(c, 1.2, 3.4);
  const tone = c.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 4500;
  const wet = c.createGain(); wet.gain.value = .26;
  room.connect(tone); tone.connect(wet); wet.connect(comp);

  noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

function audio(){
  if (ctx){
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC({ latencyHint: "interactive" });
  wire(ctx);
  return ctx;
}

function send(node, rev){
  node.connect(bus);
  if (rev){
    const s = ctx.createGain();
    s.gain.value = rev;
    node.connect(s);
    s.connect(room);
  }
}

function env(g, t, vol, a, d){
  g.gain.setValueAtTime(.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + a);
  g.gain.exponentialRampToValueAtTime(.0001, t + a + d);
}

function tone(t, { f, to = f, type = "sine", vol = .1, a = .004, d = .1, rev = 0, detune = 0 }){
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.detune.value = detune;
  o.frequency.setValueAtTime(f, t);
  if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + a + d);
  env(g, t, vol, a, d);
  o.connect(g); send(g, rev);
  o.start(t); o.stop(t + a + d + .05);
}

function hiss(t, { type = "bandpass", f = 1000, to = f, q = 1, vol = .1, a = .004, d = .1, rev = 0 }){
  const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true;
  fl.type = type; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t);
  if (to !== f) fl.frequency.exponentialRampToValueAtTime(to, t + a + d);
  env(g, t, vol, a, d);
  s.connect(fl); fl.connect(g); send(g, rev);
  s.start(t, Math.random() * .5); s.stop(t + a + d + .05);
}

function swell(t, { from, to, f = 55, vol = .1, a = .3, d = .6, rev = .3 }){
  const lp = ctx.createBiquadFilter(), g = ctx.createGain();
  lp.type = "lowpass"; lp.Q.value = 7;
  lp.frequency.setValueAtTime(from, t);
  lp.frequency.exponentialRampToValueAtTime(to, t + a + d);
  env(g, t, vol, a, d);
  for (const cents of [-8, 8]){
    const o = ctx.createOscillator();
    o.type = "sawtooth"; o.frequency.value = f; o.detune.value = cents;
    o.connect(lp); o.start(t); o.stop(t + a + d + .05);
  }
  lp.connect(g); send(g, rev);
}

const thump = (t, f = 90, vol = .45, d = .2) => tone(t, { f, to: f * .45, vol, d, a: .003 });
const click = (t, vol = .1, f = 3000) => hiss(t, { type: "highpass", f, vol, d: .018, a: .001 });

const SOUNDS = {
  button(t){
    click(t, .16, 2600);
    tone(t, { f: 640, to: 230, type: "square", vol: .05, d: .035 });
  },
  toggleOn(t){
    click(t, .14);
    tone(t,       { f: 520, to: 780,  type: "triangle", vol: .1,  d: .06 });
    tone(t + .05, { f: 780, to: 1040, type: "triangle", vol: .08, d: .08, rev: .18 });
  },
  toggleOff(t){
    click(t, .14);
    tone(t, { f: 760, to: 430, type: "triangle", vol: .1, d: .09 });
  },
  mode(t){
    thump(t, 120, .32, .14);
    click(t + .004, .13, 2200);
    tone(t + .03, { f: 330, to: 495, type: "triangle", vol: .055, d: .07,  rev: .2 });
    tone(t + .09, { f: 495, to: 660, type: "triangle", vol: .05,  d: .11, rev: .28 });
  },
  panelOpen(t){
    hiss(t, { f: 480, to: 2600, q: 1.4, vol: .08, a: .012, d: .11 });
    click(t + .11, .09, 2400);
    tone(t + .1, { f: 420, to: 540, vol: .05, d: .07 });
  },
  panelClose(t){
    hiss(t, { f: 2600, to: 480, q: 1.4, vol: .07, a: .012, d: .1 });
    click(t + .1, .1, 1800);
    thump(t + .1, 110, .16, .08);
  },
  next(t){
    tone(t, { f: 260, to: 1150, type: "sawtooth", vol: .045, d: .09 });
    click(t + .095, .14);
  },
  prev(t){
    tone(t, { f: 1150, to: 260, type: "sawtooth", vol: .045, d: .09 });
    click(t + .095, .14);
  },
  play(t){
    thump(t, 130, .28, .12);
    tone(t + .01, { f: 440, to: 660, type: "triangle", vol: .055, d: .13, rev: .25 });
  },
  pause(t){
    click(t, .14);
    tone(t, { f: 560, to: 330, type: "triangle", vol: .1, d: .12 });
    thump(t + .02, 110, .14, .08);
  },
  stop(t){
    thump(t, 100, .34, .16);
    click(t, .11, 1800);
  },
  popOpen(t){
    tone(t, { f: 520, to: 980, vol: .11, d: .06 });
    hiss(t, { f: 3000, q: 2, vol: .05, d: .03 });
  },
  popClose(t){
    tone(t, { f: 900, to: 460, vol: .08, d: .05 });
  },
  select(t){
    tone(t,       { f: 880,  type: "triangle", vol: .08, d: .07, rev: .2 });
    tone(t + .05, { f: 1320, type: "triangle", vol: .06, d: .1,  rev: .3 });
  },
  miniIn(t){
    hiss(t, { f: 260, to: 3800, q: .9, vol: .15, a: .06, d: .24, rev: .25 });
    thump(t + .27, 140, .24, .1);
    click(t + .27, .09, 2600);
  },
  miniOut(t){
    hiss(t, { f: 3800, to: 240, q: .9, vol: .13, a: .03, d: .26, rev: .25 });
    thump(t + .3, 85, .38, .2);
    click(t + .3, .09, 1800);
  },
  powerOn(t){
    click(t, .15, 2000);
    thump(t + .01, 62, .75, .45);
    swell(t + .05, { from: 160, to: 3600, vol: .1, a: .35, d: .55 });
    tone(t + .62, { f: 659.25,  type: "triangle", vol: .08,  d: .5,  rev: .55 });
    tone(t + .74, { f: 987.77,  type: "triangle", vol: .07,  d: .7,  rev: .6 });
    tone(t + .74, { f: 1318.51, vol: .025, d: .8, rev: .6 });
  },
  powerOff(t){
    tone(t, { f: 987.77, to: 659.25, type: "triangle", vol: .06, d: .22, rev: .4 });
    swell(t + .05, { from: 3200, to: 90, vol: .09, a: .02, d: .55 });
    thump(t + .5, 70, .65, .4);
    click(t + .5, .13, 1600);
  }
};

const ALIAS = { startup: "powerOn", power: "powerOff", panel: "panelOpen" };

export function sound(name = "button"){
  try {
    if (!audio()) return;
    (SOUNDS[ALIAS[name] || name] || SOUNDS.button)(ctx.currentTime + .006);
  } catch (_){}
}

export async function renderSound(name, seconds = 2.5){
  const saved = [ctx, bus, room, noiseBuf];
  const off = new OfflineAudioContext(2, Math.ceil(44100 * seconds), 44100);
  try {
    ctx = off; wire(off);
    (SOUNDS[ALIAS[name] || name] || SOUNDS.button)(.01);
  } finally {
    [ctx, bus, room, noiseBuf] = saved;
  }
  return off.startRendering();
}


export const wait = ms => new Promise(r => setTimeout(r, ms));
export const frames = (n = 2) => new Promise(r => {
  const step = () => (--n <= 0 ? r() : requestAnimationFrame(step));
  requestAnimationFrame(step);
  setTimeout(r, 80 * n);
});

export function replay(el, cls, ms = 700){
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  clearTimeout(el["_fx_" + cls]);
  el["_fx_" + cls] = setTimeout(() => el.classList.remove(cls), ms);
}

function index(list){
  list.forEach((el, i) => el.style.setProperty("--i", i));
}

export function powerOn(){
  const body = document.body;
  index($$(".anrow .ch"));
  index($$(".transport .tgroup .btn"));
  index($$("#plist .row").slice(0, 16));
  body.classList.add("powering");
  setTimeout(() => sound("powerOn"), 60);
  setTimeout(() => body.classList.remove("powering"), 1700);
}

let offRun = null;
export function powerOff(){
  if (offRun) return offRun;
  sound("powerOff");
  document.body.classList.add("powering-off");
  offRun = wait(680);
  return offRun;
}

export function initFx(){
  on("track:changed", () => {
    replay($(".artwin"), "fx-swap", 600);
    replay($("#miniArt"), "fx-swap", 600);
    replay($("#nameWrap"), "fx-slide", 500);
    replay($("#wave"), "fx-wave", 700);
  });
}
