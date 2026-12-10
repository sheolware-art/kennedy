
const TAU = Math.PI * 2;
const WELL = "#171719";
const SILK = "162,164,167";
const AMBER = "255,179,64";
const RED = "255,61,46";

let font = "";
function fontFamily(){
  if (!font) font = getComputedStyle(document.body).fontFamily || "sans-serif";
  return font;
}

let caption = "", captionAt = 0;
const NAMES = { bars: "SPECTRUM BARS", needle: "ANALOG VU", scope: "PHASE SCOPE", ridge: "RIDGELINE",
  eye: "MAGIC EYE", osc: "OSCILLOSCOPE", gram: "SPECTROGRAM", loud: "LOUDNESS" };
export function announce(mode){
  caption = NAMES[mode] || "";
  captionAt = performance.now();
}

export function drawCaption(g, w, h, dpr, ice){
  if (!caption) return false;
  const age = (performance.now() - captionAt) / 1000;
  if (age > 1.8){ caption = ""; return false; }
  const a = age < 1.1 ? 1 : 1 - (age - 1.1) / .7;
  g.save();
  g.font = `${7 * dpr}px ${fontFamily()}`;
  g.letterSpacing = `${1.4 * dpr}px`;
  g.textAlign = "right";
  g.textBaseline = "top";
  g.fillStyle = `rgba(${ice},${(.75 * a).toFixed(3)})`;
  g.shadowColor = `rgba(${ice},${(.6 * a).toFixed(3)})`;
  g.shadowBlur = 8 * dpr;
  g.fillText(caption, w - 6 * dpr, 5 * dpr);
  g.restore();
  return true;
}


function rms(buf){
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}
function peak(buf){
  let p = 0;
  for (let i = 0; i < buf.length; i++){ const v = Math.abs(buf[i]); if (v > p) p = v; }
  return p;
}
const dbOf = v => 20 * Math.log10(Math.max(v, 1e-6));
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;

function rounded(g, x, y, w, h, r){
  g.beginPath();
  if (typeof g.roundRect === "function") g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

let fakeT = 0;
function fakeStereo(left, right){
  fakeT += 1 / 30;
  const beat = .5 + .5 * Math.sin(fakeT * 5.1) * Math.sin(fakeT * 1.3);
  const lvl = .05 + .22 * beat;
  for (let i = 0; i < left.length; i++){
    const m = (Math.random() * 2 - 1) * lvl;
    const s = (Math.random() * 2 - 1) * lvl * .35;
    left[i] = m + s;
    right[i] = m - s;
  }
}
function fakeSpectrum(out){
  fakeT += 1 / 30;
  for (let i = 0; i < out.length; i++){
    const x = i / out.length;
    const body = Math.exp(-Math.pow((x - .25) * 2.6, 2)) * .8 + .25 * (1 - x);
    out[i] = clamp(body * (.55 + .45 * Math.sin(fakeT * 3 + i * .37)) * (.7 + Math.random() * .3));
  }
}


const VU_REF_DBFS = -18;
const vuPos = db => clamp(Math.pow(10, db / 20) / Math.pow(10, 3 / 20));
const SWEEP = 44 * Math.PI / 180;
const TICKS = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
const LABELS = { "-20": "20", "-10": "10", "-7": "7", "-5": "5", "-3": "3", "0": "0", "3": "+3" };

const needles = [
  { p: 0, v: 0, led: 0 },
  { p: 0, v: 0, led: 0 }
];

function swing(n, target, dt){
  const k = 300, c = 29.5, steps = 3, h = dt / steps;
  for (let i = 0; i < steps; i++){
    n.v += (k * (target - n.p) - c * n.v) * h;
    n.p += n.v * h;
  }
  if (n.p < -.02){ n.p = -.02; n.v = 0; }
  if (n.p > 1.06){ n.p = 1.06; n.v = 0; }
}

function face(g, x, y, fw, fh, dpr, ice, n, label){
  const r = 5 * dpr;
  const cx = x + fw / 2;
  const R = Math.min(fh, (fw / 2 - 7 * dpr) / .76);
  const py = y + fh * .22 + R;
  const glow = .35 + .65 * clamp(n.p);

  g.save();
  rounded(g, x, y, fw, fh, r);
  g.clip();

  let grad = g.createLinearGradient(0, y, 0, y + fh);
  grad.addColorStop(0, "#0f1114");
  grad.addColorStop(1, "#08090b");
  g.fillStyle = grad;
  g.fillRect(x, y, fw, fh);
  const lamp = g.createRadialGradient(cx, y + fh * .95, 0, cx, y + fh * .95, fw * .62);
  lamp.addColorStop(0, `rgba(${ice},${(.20 * glow).toFixed(3)})`);
  lamp.addColorStop(.55, `rgba(${ice},${(.07 * glow).toFixed(3)})`);
  lamp.addColorStop(1, `rgba(${ice},0)`);
  g.fillStyle = lamp;
  g.fillRect(x, y, fw, fh);

  const ang = p => -Math.PI / 2 - SWEEP + p * SWEEP * 2;
  const p0 = vuPos(0);
  g.lineCap = "butt";
  g.lineWidth = 1.1 * dpr;
  g.strokeStyle = `rgba(${SILK},.55)`;
  g.beginPath(); g.arc(cx, py, R * .9, ang(0), ang(p0)); g.stroke();
  g.lineWidth = 3.2 * dpr;
  g.strokeStyle = `rgba(${RED},.75)`;
  g.beginPath(); g.arc(cx, py, R * .9 + 1.2 * dpr, ang(p0), ang(1)); g.stroke();

  g.font = `${6.4 * dpr}px ${fontFamily()}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (const db of TICKS){
    const a = ang(vuPos(db));
    const major = db in LABELS || db === 0;
    const r0 = R * .9, r1 = R * (major ? .97 : .945);
    g.strokeStyle = db > 0 ? `rgba(${RED},.85)` : `rgba(${SILK},.7)`;
    g.lineWidth = (major ? 1.2 : .9) * dpr;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r0, py + Math.sin(a) * r0);
    g.lineTo(cx + Math.cos(a) * r1, py + Math.sin(a) * r1);
    g.stroke();
    if (LABELS[db]){
      const rl = R * 1.045;
      g.fillStyle = db > 0 ? `rgba(${RED},.9)` : `rgba(${SILK},.75)`;
      g.fillText(LABELS[db], cx + Math.cos(a) * rl, py + Math.sin(a) * rl);
    }
  }
  g.fillStyle = `rgba(${SILK},.5)`;
  g.font = `${7 * dpr}px ${fontFamily()}`;
  const am = ang(.1), ap = ang(.97);
  g.fillText("−", cx + Math.cos(am) * R * .78, py + Math.sin(am) * R * .78);
  g.fillStyle = `rgba(${RED},.7)`;
  g.fillText("+", cx + Math.cos(ap) * R * .78, py + Math.sin(ap) * R * .78);

  g.font = `600 ${8 * dpr}px ${fontFamily()}`;
  g.fillStyle = `rgba(${SILK},.42)`;
  g.fillText("VU", cx, Math.min(y + fh * .6, py - R * .45));

  const lx = x + fw - 9 * dpr, ly = y + 9 * dpr, lr = 2.4 * dpr;
  g.beginPath(); g.arc(lx, ly, lr, 0, TAU);
  g.fillStyle = n.led > 0 ? `rgba(${RED},${(.45 + .55 * n.led).toFixed(3)})` : "#2a1312";
  if (n.led > 0){ g.shadowColor = `rgba(${RED},.9)`; g.shadowBlur = 8 * dpr * n.led; }
  g.fill();
  g.shadowBlur = 0;

  const a = ang(clamp(n.p, -.02, 1.06));
  const tip = R * .99, base = 0;
  const nx = Math.cos(a), ny = Math.sin(a);
  g.lineCap = "round";
  g.strokeStyle = "rgba(0,0,0,.55)";
  g.lineWidth = 1.6 * dpr;
  g.beginPath();
  g.moveTo(cx + nx * base + 2.2 * dpr, py + ny * base + 2.6 * dpr);
  g.lineTo(cx + nx * tip + 2.2 * dpr, py + ny * tip + 2.6 * dpr);
  g.stroke();
  g.strokeStyle = "#f3efe6";
  g.lineWidth = 1.25 * dpr;
  g.shadowColor = `rgba(${ice},.55)`;
  g.shadowBlur = 5 * dpr;
  g.beginPath();
  g.moveTo(cx + nx * base, py + ny * base);
  g.lineTo(cx + nx * tip, py + ny * tip);
  g.stroke();
  g.shadowBlur = 0;

  grad = g.createLinearGradient(0, y + fh * .7, 0, y + fh);
  grad.addColorStop(0, "rgba(4,5,6,0)");
  grad.addColorStop(.45, "rgba(4,5,6,.78)");
  grad.addColorStop(1, "rgba(4,5,6,.95)");
  g.fillStyle = grad;
  g.fillRect(x, y + fh * .7, fw, fh * .3);
  g.fillStyle = "rgba(255,255,255,.05)";
  g.fillRect(x, y + fh * .83, fw, Math.max(1, .6 * dpr));
  if (py < y + fh - 2 * dpr){
    const hr = 3.6 * dpr;
    const hub = g.createRadialGradient(cx - hr * .4, py - hr * .4, 0, cx, py, hr);
    hub.addColorStop(0, "#5a5d62");
    hub.addColorStop(.6, "#26282c");
    hub.addColorStop(1, "#0b0c0e");
    g.beginPath(); g.arc(cx, py, hr, 0, TAU);
    g.fillStyle = hub;
    g.fill();
    g.lineWidth = .8 * dpr;
    g.strokeStyle = "rgba(0,0,0,.8)";
    g.stroke();
  }
  g.font = `${6.5 * dpr}px ${fontFamily()}`;
  g.textAlign = "left";
  g.fillStyle = `rgba(${SILK},.55)`;
  g.fillText(label, x + 7 * dpr, y + fh - 7 * dpr);
  g.textAlign = "right";
  g.fillStyle = `rgba(${SILK},.3)`;
  g.fillText("KENNEDY", x + fw - 7 * dpr, y + fh - 7 * dpr);

  grad = g.createLinearGradient(0, y, 0, y + fh);
  grad.addColorStop(0, "rgba(255,255,255,.075)");
  grad.addColorStop(.42, "rgba(255,255,255,.012)");
  grad.addColorStop(.43, "rgba(255,255,255,0)");
  grad.addColorStop(1, "rgba(0,0,0,.35)");
  g.fillStyle = grad;
  g.fillRect(x, y, fw, fh);
  g.restore();

  rounded(g, x + .5 * dpr, y + .5 * dpr, fw - dpr, fh - dpr, r);
  g.lineWidth = dpr;
  g.strokeStyle = "rgba(255,255,255,.07)";
  g.stroke();
  rounded(g, x - .5 * dpr, y - .5 * dpr, fw + dpr, fh + dpr, r + dpr);
  g.strokeStyle = "rgba(0,0,0,.85)";
  g.stroke();
}

function drawNeedles(g, w, h, dpr, ice, input){
  const { left, right, live, playing } = input;
  const dt = input.dt || 1 / 30;
  const bufs = [left, right];
  if (playing && !live) fakeStereo(left, right);

  let moving = false;
  needles.forEach((n, i) => {
    let target = 0, hot = false;
    if (playing){
      const b = bufs[i];
      target = vuPos(dbOf(rms(b)) - VU_REF_DBFS);
      hot = peak(b) > .89;
    }
    swing(n, target, dt);
    n.led = hot ? 1 : Math.max(0, n.led - dt * 2.2);
    if (Math.abs(n.p) > .002 || Math.abs(n.v) > .002 || n.led > 0) moving = true;
  });

  g.clearRect(0, 0, w, h);
  const pad = 4 * dpr, gap = 10 * dpr;
  const fh = h - pad * 2;
  const fw = Math.min((w - pad * 2 - gap) / 2, fh * 2.6);
  const x0 = (w - (fw * 2 + gap)) / 2;
  face(g, x0, pad, fw, fh, dpr, ice, needles[0], "L");
  face(g, x0 + fw + gap, pad, fw, fh, dpr, ice, needles[1], "R");
  return moving;
}


let trail = null, trailG = null;
let corr = 0, bal = 0, scopeIdle = 0;

function drawScope(g, w, h, dpr, ice, input){
  const { live, playing } = input;
  if (playing && !live) fakeStereo(input.left, input.right);
  const from = Math.max(0, input.left.length - 1024);
  const left = input.left.subarray(from), right = input.right.subarray(from);

  if (!trail || trail.width !== w || trail.height !== h){
    trail = document.createElement("canvas");
    trail.width = w; trail.height = h;
    trailG = trail.getContext("2d");
  }

  const pad = 6 * dpr;
  const baseY = h - pad - 2 * dpr;
  const R = Math.min(h - pad * 2 - 6 * dpr, w * .28);
  const cx = w / 2;

  trailG.globalCompositeOperation = "destination-out";
  trailG.fillStyle = "rgba(0,0,0,.26)";
  trailG.fillRect(0, 0, w, h);
  trailG.globalCompositeOperation = "lighter";

  let sll = 0, srr = 0, slr = 0, energy = 0;
  if (playing){
    const dot = Math.max(1, 1.5 * dpr);
    for (let i = 0; i < left.length; i += 2){
      const l = left[i], r = right[i];
      sll += l * l; srr += r * r; slr += l * r;
      const mid = (l + r) * Math.SQRT1_2, side = (r - l) * Math.SQRT1_2;
      const amp = Math.hypot(mid, side);
      if (amp < 1e-4) continue;
      const t = clamp((dbOf(amp) + 48) / 48);
      const flip = mid < 0 ? -1 : 1;
      const a = Math.atan2(side * flip, mid * flip);
      const rr = t * R;
      const x = cx + Math.sin(a) * rr, y = baseY - Math.cos(a) * rr;
      trailG.fillStyle = Math.abs(a) <= Math.PI / 4 ? `rgba(${ice},.42)` : `rgba(${AMBER},.55)`;
      trailG.fillRect(x - dot / 2, y - dot / 2, dot, dot);
      energy += t;
    }
  }
  trailG.globalCompositeOperation = "source-over";

  const den = Math.sqrt(sll * srr);
  const c = den > 1e-9 ? slr / den : (playing && sll + srr < 1e-9 ? corr : 0);
  corr += (c - corr) * .18;
  const b = playing && sll + srr > 1e-9 ? clamp((dbOf(Math.sqrt(srr)) - dbOf(Math.sqrt(sll))) / 12, -1, 1) : 0;
  bal += (b - bal) * .15;
  scopeIdle = playing ? 0 : scopeIdle + 1;

  g.clearRect(0, 0, w, h);

  g.lineWidth = dpr;
  for (const f of [1, .66, .33]){
    g.strokeStyle = `rgba(${SILK},${f === 1 ? .16 : .07})`;
    g.beginPath(); g.arc(cx, baseY, R * f, Math.PI, 0); g.stroke();
  }
  g.font = `${6.4 * dpr}px ${fontFamily()}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (const [deg, txt] of [[-90, "−S"], [-45, "L"], [0, "M"], [45, "R"], [90, "+S"]]){
    const a = deg * Math.PI / 180;
    g.strokeStyle = `rgba(${SILK},${deg === 0 ? .1 : .06})`;
    g.beginPath();
    g.moveTo(cx, baseY);
    g.lineTo(cx + Math.sin(a) * R, baseY - Math.cos(a) * R);
    g.stroke();
    g.fillStyle = `rgba(${SILK},.45)`;
    const lr = R + 7 * dpr;
    let lx = cx + Math.sin(a) * lr, ly = baseY - Math.cos(a) * lr;
    if (Math.abs(deg) === 90) ly -= 5 * dpr;
    g.fillText(txt, lx, Math.max(5 * dpr, ly));
  }
  g.strokeStyle = `rgba(${SILK},.18)`;
  g.beginPath(); g.moveTo(cx - R - 4 * dpr, baseY); g.lineTo(cx + R + 4 * dpr, baseY); g.stroke();

  g.save();
  g.globalCompositeOperation = "lighter";
  g.filter = `blur(${(2.2 * dpr).toFixed(1)}px)`;
  g.globalAlpha = .55;
  g.drawImage(trail, 0, 0);
  g.filter = "none";
  g.globalAlpha = 1;
  g.drawImage(trail, 0, 0);
  g.restore();

  const side = cx - R - 26 * dpr;
  if (side > 70 * dpr){
    const sw = Math.min(side - 14 * dpr, 150 * dpr);
    hBar(g, cx - R - 22 * dpr - sw, h / 2, sw, dpr, ice, "CORRELATION", corr, ["−1", "0", "+1"], corr < 0);
    hBar(g, cx + R + 22 * dpr, h / 2, sw, dpr, ice, "BALANCE", bal, ["L", "C", "R"], false);
  }

  return playing || scopeIdle < 24 || Math.abs(corr) > .01 || Math.abs(bal) > .01;
}

function hBar(g, x, cy, w, dpr, ice, title, value, ticks, warn){
  const col = warn ? AMBER : ice;
  g.font = `${6.4 * dpr}px ${fontFamily()}`;
  g.textBaseline = "middle";
  g.textAlign = "center";
  g.fillStyle = `rgba(${SILK},.5)`;
  g.letterSpacing = `${1.2 * dpr}px`;
  g.fillText(title, x + w / 2, cy - 14 * dpr);
  g.letterSpacing = "0px";

  rounded(g, x, cy - 2 * dpr, w, 4 * dpr, 2 * dpr);
  g.fillStyle = "#07080a";
  g.fill();
  g.lineWidth = dpr;
  g.strokeStyle = "rgba(255,255,255,.06)";
  g.stroke();

  const mid = x + w / 2, pos = x + w * (value + 1) / 2;
  g.fillStyle = `rgba(${col},.35)`;
  g.fillRect(Math.min(mid, pos), cy - 1 * dpr, Math.abs(pos - mid), 2 * dpr);

  for (let i = 0; i < 3; i++){
    const tx = x + w * i / 2;
    g.fillStyle = `rgba(${SILK},.22)`;
    g.fillRect(tx - .5 * dpr, cy + 4 * dpr, dpr, 3 * dpr);
    g.fillStyle = `rgba(${SILK},.45)`;
    g.fillText(ticks[i], tx, cy + 12 * dpr);
  }

  g.save();
  g.shadowColor = `rgba(${col},.9)`;
  g.shadowBlur = 8 * dpr;
  rounded(g, pos - 2 * dpr, cy - 4 * dpr, 4 * dpr, 8 * dpr, 1.5 * dpr);
  g.fillStyle = `rgb(${col})`;
  g.fill();
  g.restore();
}


const RIDGES = 26, POINTS = 72;
const ridges = Array.from({ length: RIDGES }, () => new Float32Array(POINTS));
let ridgeHead = 0, ridgeFrame = 0;
const snap = new Float32Array(POINTS);

function spectrumSnap(input){
  const { freq, nyq, live, playing } = input;
  if (!playing){ snap.fill(0); return; }
  if (!live || !freq){ fakeSpectrum(snap); return; }
  const bins = freq.length, lo = 40, hi = 16000;
  const at = u => lo * Math.pow(hi / lo, clamp(u));
  for (let j = 0; j < POINTS; j++){
    const f0 = at((j - .5) / (POINTS - 1)), f1 = at((j + .5) / (POINTS - 1));
    const a = clamp(Math.floor(f0 / nyq * bins), 0, bins - 1);
    const z = clamp(Math.ceil(f1 / nyq * bins), a + 1, bins);
    let top = -Infinity;
    for (let k = a; k < z; k++) if (freq[k] > top) top = freq[k];
    const t = Math.log10(Math.max(Math.sqrt(f0 * f1), 300) / 300) / Math.log10(16000 / 300);
    const tilt = Math.max(0, 12 * t);
    snap[j] = clamp((top + tilt + 74) / 50);
  }
  for (let j = 1; j < POINTS - 1; j++) snap[j] = snap[j] * .6 + (snap[j - 1] + snap[j + 1]) * .2;
}

function drawRidges(g, w, h, dpr, ice, input){
  spectrumSnap(input);
  if ((ridgeFrame++ & 1) === 0){
    ridgeHead = (ridgeHead + 1) % RIDGES;
    ridges[ridgeHead].set(snap);
  } else {
    const cur = ridges[ridgeHead];
    for (let j = 0; j < POINTS; j++) cur[j] = Math.max(cur[j], snap[j]);
  }

  g.clearRect(0, 0, w, h);
  const pad = 8 * dpr;
  const depthY = h * .6;
  const ampH = h * .5;
  let moving = false;

  g.font = `${6 * dpr}px ${fontFamily()}`;
  g.textAlign = "center";
  g.textBaseline = "bottom";
  for (const [f, txt] of [[100, "100"], [1000, "1k"], [10000, "10k"]]){
    const u = Math.log(f / 40) / Math.log(16000 / 40);
    const x = pad + u * (w - pad * 2);
    g.fillStyle = `rgba(${SILK},.3)`;
    g.fillText(txt, x, h - 1 * dpr);
  }

  for (let k = RIDGES - 1; k >= 0; k--){
    const line = ridges[(ridgeHead - k + RIDGES) % RIDGES];
    const age = k / (RIDGES - 1);
    const base = h - pad - 3 * dpr - Math.pow(age, .9) * depthY;
    const span = (w - pad * 2) * (1 - .34 * age);
    const x0 = w / 2 - span / 2;
    const amp = ampH * (1 - .42 * age);

    const step = span / (POINTS - 1);
    const trace = () => {
      g.moveTo(x0, base - line[0] * amp);
      for (let j = 1; j < POINTS; j++){
        const mx = x0 + step * (j - .5), my = base - (line[j] + line[j - 1]) / 2 * amp;
        g.quadraticCurveTo(x0 + step * (j - 1), base - line[j - 1] * amp, mx, my);
      }
      g.lineTo(x0 + span, base - line[POINTS - 1] * amp);
    };
    for (let j = 0; j < POINTS; j++) if (line[j] > .003){ moving = true; break; }

    g.beginPath();
    trace();
    g.lineTo(x0 + span, base + 2 * dpr);
    g.lineTo(x0, base + 2 * dpr);
    g.closePath();
    g.fillStyle = WELL;
    g.fill();

    const fresh = Math.pow(1 - age, 1.6);
    const alpha = .12 + .88 * fresh;
    const lineCol = g.createLinearGradient(x0, 0, x0 + span, 0);
    lineCol.addColorStop(0, `rgba(${ice},0)`);
    lineCol.addColorStop(.07, `rgba(${ice},${alpha.toFixed(3)})`);
    lineCol.addColorStop(.86, `rgba(${ice},${alpha.toFixed(3)})`);
    lineCol.addColorStop(1, `rgba(${ice},0)`);
    g.beginPath();
    trace();
    if (k === 0){
      g.strokeStyle = `rgba(${ice},.14)`;
      g.lineWidth = 4 * dpr;
      g.stroke();
    }
    g.strokeStyle = lineCol;
    g.lineWidth = (k === 0 ? 1.6 : 1.1) * dpr;
    g.stroke();
  }
  if (!input.playing){
    for (const line of ridges) for (let j = 0; j < POINTS; j++) line[j] *= .9;
  }
  return moving;
}


const eyes = [{ v: 0 }, { v: 0 }];

function tube(g, cx, cy, R, dpr, ice, level, label){
  let gr = g.createRadialGradient(cx - R * .3, cy - R * .35, R * .15, cx, cy, R * 1.1);
  gr.addColorStop(0, "#606369");
  gr.addColorStop(.55, "#2a2c30");
  gr.addColorStop(1, "#0a0b0d");
  g.beginPath(); g.arc(cx, cy, R * 1.1, 0, TAU); g.fillStyle = gr; g.fill();
  g.beginPath(); g.arc(cx, cy, R * .97, 0, TAU); g.fillStyle = "#040506"; g.fill();

  const open = (1 - clamp(level)) * Math.PI * .46 + .05;
  const rIn = R * .3, rOut = R * .86;
  const a0 = -Math.PI / 2 + open, a1 = -Math.PI / 2 - open + TAU;
  const glow = g.createRadialGradient(cx, cy, rIn, cx, cy, rOut);
  glow.addColorStop(0, `rgba(${ice},.95)`);
  glow.addColorStop(.5, `rgba(${ice},.5)`);
  glow.addColorStop(1, `rgba(${ice},.1)`);
  g.save();
  g.shadowColor = `rgba(${ice},.85)`;
  g.shadowBlur = (6 + 8 * clamp(level)) * dpr;
  g.beginPath();
  g.arc(cx, cy, rOut, a0, a1);
  g.arc(cx, cy, rIn, a1, a0, true);
  g.closePath();
  g.fillStyle = glow;
  g.fill();
  g.restore();

  g.save();
  g.beginPath(); g.arc(cx, cy, rOut, a0, a1); g.arc(cx, cy, rIn, a1, a0, true); g.closePath(); g.clip();
  g.strokeStyle = "rgba(0,0,0,.22)";
  g.lineWidth = .7 * dpr;
  for (let k = 0; k < 48; k++){
    const a = k / 48 * TAU;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
    g.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
    g.stroke();
  }
  g.restore();
  g.strokeStyle = `rgba(${ice},.95)`;
  g.lineWidth = 1.3 * dpr;
  for (const a of [a0, a1]){
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
    g.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
    g.stroke();
  }

  gr = g.createRadialGradient(cx - rIn * .35, cy - rIn * .4, 0, cx, cy, rIn);
  gr.addColorStop(0, "#3d4046");
  gr.addColorStop(.7, "#111214");
  gr.addColorStop(1, "#050506");
  g.beginPath(); g.arc(cx, cy, rIn * .9, 0, TAU); g.fillStyle = gr; g.fill();
  g.beginPath();
  g.ellipse(cx - R * .22, cy - R * .5, R * .44, R * .14, -.45, 0, TAU);
  g.fillStyle = "rgba(255,255,255,.07)";
  g.fill();

  g.font = `${6.6 * dpr}px ${fontFamily()}`;
  g.textAlign = "center";
  g.textBaseline = "top";
  g.fillStyle = `rgba(${SILK},.5)`;
  g.fillText(label, cx, cy + R * 1.16);
}

function drawEyes(g, w, h, dpr, ice, input){
  const { left, right, live, playing } = input;
  if (playing && !live) fakeStereo(left, right);
  let moving = false;
  [left, right].forEach((b, i) => {
    const t = playing ? clamp((dbOf(rms(b)) + 40) / 34) : 0;
    const e = eyes[i];
    e.v += (t - e.v) * (t > e.v ? .45 : .1);
    if (e.v > .002) moving = true;
  });

  g.clearRect(0, 0, w, h);
  const R = Math.min(h * .4, w * .17);
  const cy = h * .44;
  const off = R * 1.75;
  tube(g, w / 2 - off, cy, R, dpr, ice, eyes[0].v, "L");
  tube(g, w / 2 + off, cy, R, dpr, ice, eyes[1].v, "R");
  return moving;
}


let osc = null, oscG = null, oscGain = 4, oscIdle = 0;

function drawOsc(g, w, h, dpr, ice, input){
  const { left, right, live, playing, rate } = input;
  if (playing && !live) fakeStereo(left, right);
  if (!osc || osc.width !== w || osc.height !== h){
    osc = document.createElement("canvas");
    osc.width = w; osc.height = h;
    oscG = osc.getContext("2d");
  }
  oscIdle = playing ? 0 : oscIdle + 1;

  const pad = 4 * dpr, x0 = pad, y0 = pad, sw = w - pad * 2, sh = h - pad * 2;
  const n = left.length, N = Math.min(512, n >> 1);

  oscG.globalCompositeOperation = "destination-out";
  oscG.fillStyle = "rgba(0,0,0,.58)";
  oscG.fillRect(0, 0, w, h);
  oscG.globalCompositeOperation = "lighter";

  if (playing){
    let top = 0;
    for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(left[i] + right[i]));
    const hyst = top * .1;
    let trig = 0, frac = 0, armed = false;
    for (let i = 1; i < n - N; i++){
      const a = left[i - 1] + right[i - 1], b = left[i] + right[i];
      if (a < -hyst) armed = true;
      if (armed && a < 0 && b >= 0){ trig = i - 1; frac = a / (a - b); break; }
    }
    let pk = 0;
    for (let i = 0; i < N; i++) pk = Math.max(pk, Math.abs((left[trig + i] + right[trig + i]) / 2));
    const want = pk > 1e-4 ? clamp(.8 / pk, .5, 40) : oscGain;
    oscGain += (want - oscGain) * .08;

    oscG.beginPath();
    for (let i = 0; i <= N; i++){
      const m = (left[trig + i] + right[trig + i]) / 2;
      const x = x0 + sw * (i - frac) / (N - 1), y = y0 + sh / 2 - m * oscGain * sh * .45;
      if (i) oscG.lineTo(x, y); else oscG.moveTo(x, y);
    }
    oscG.strokeStyle = `rgba(${ice},.16)`;
    oscG.lineWidth = 5 * dpr;
    oscG.stroke();
    oscG.strokeStyle = `rgba(${ice},.95)`;
    oscG.lineWidth = 1.3 * dpr;
    oscG.stroke();
  }
  oscG.globalCompositeOperation = "source-over";

  g.clearRect(0, 0, w, h);
  const r = 6 * dpr;
  g.save();
  rounded(g, x0, y0, sw, sh, r);
  g.clip();
  const bg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, sw * .6);
  bg.addColorStop(0, "#0c1013");
  bg.addColorStop(1, "#050607");
  g.fillStyle = bg;
  g.fillRect(x0, y0, sw, sh);

  const divY = 4, cell = sh / divY, divX = Math.max(4, Math.round(sw / cell)), cw = sw / divX;
  g.lineWidth = Math.max(1, .7 * dpr);
  g.strokeStyle = `rgba(${ice},.09)`;
  g.beginPath();
  for (let i = 1; i < divX; i++){ g.moveTo(x0 + i * cw, y0); g.lineTo(x0 + i * cw, y0 + sh); }
  for (let i = 1; i < divY; i++){ g.moveTo(x0, y0 + i * cell); g.lineTo(x0 + sw, y0 + i * cell); }
  g.stroke();
  g.strokeStyle = `rgba(${ice},.2)`;
  g.beginPath();
  for (let i = 0; i <= divX * 5; i++){ const x = x0 + i * cw / 5; g.moveTo(x, y0 + sh / 2 - 2 * dpr); g.lineTo(x, y0 + sh / 2 + 2 * dpr); }
  for (let i = 0; i <= divY * 5; i++){ const y = y0 + i * cell / 5; g.moveTo(x0 + sw / 2 - 2 * dpr, y); g.lineTo(x0 + sw / 2 + 2 * dpr, y); }
  g.stroke();

  if (!playing && oscIdle > 10){
    g.strokeStyle = `rgba(${ice},.35)`;
    g.lineWidth = 1.1 * dpr;
    g.beginPath(); g.moveTo(x0, y0 + sh / 2); g.lineTo(x0 + sw, y0 + sh / 2); g.stroke();
  }
  g.globalCompositeOperation = "lighter";
  g.filter = `blur(${(2.5 * dpr).toFixed(1)}px)`;
  g.globalAlpha = .7;
  g.drawImage(osc, 0, 0);
  g.filter = "none";
  g.globalAlpha = 1;
  g.drawImage(osc, 0, 0);
  g.globalCompositeOperation = "source-over";

  g.fillStyle = "rgba(0,0,0,.16)";
  for (let y = y0; y < y0 + sh; y += 3 * dpr) g.fillRect(x0, y, sw, Math.max(1, .8 * dpr));
  const vig = g.createRadialGradient(w / 2, h / 2, sh * .35, w / 2, h / 2, sw * .62);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,.55)");
  g.fillStyle = vig;
  g.fillRect(x0, y0, sw, sh);
  const ms = N / (rate || 44100) * 1000 / divX;
  g.font = `${6.4 * dpr}px ${fontFamily()}`;
  g.textAlign = "left";
  g.textBaseline = "bottom";
  g.fillStyle = `rgba(${ice},.55)`;
  g.fillText(`CH1   ${ms.toFixed(1)} ms/div   AUTO ×${oscGain.toFixed(1)}`, x0 + 7 * dpr, y0 + sh - 5 * dpr);
  g.restore();

  rounded(g, x0 - .5 * dpr, y0 - .5 * dpr, sw + dpr, sh + dpr, r + dpr);
  g.lineWidth = dpr;
  g.strokeStyle = "rgba(0,0,0,.9)";
  g.stroke();
  rounded(g, x0 + .5 * dpr, y0 + .5 * dpr, sw - dpr, sh - dpr, r);
  g.strokeStyle = "rgba(255,255,255,.06)";
  g.stroke();
  return playing || oscIdle < 24;
}


let gram = null, gramG = null, lut = null, lutFor = "";

function palette(ice){
  const [r, gg, b] = ice.split(",").map(Number);
  const stops = [
    [0, [18, 19, 22]], [.25, [18 + r * .22, 19 + gg * .22, 22 + b * .22]],
    [.55, [r * .75, gg * .75, b * .75]], [.75, [r, gg, b]],
    [.9, [r + (255 - r) * .55, gg + (255 - gg) * .55, b + (255 - b) * .55]], [1, [255, 250, 240]]
  ];
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++){
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [ta, ca] = stops[k], [tb, cb] = stops[k + 1];
    const u = (t - ta) / (tb - ta);
    for (let c = 0; c < 3; c++) out[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * u;
  }
  return out;
}

function drawGram(g, w, h, dpr, ice, input){
  const { freq, nyq, live, playing } = input;
  if (!gram || gram.width !== w || gram.height !== h){
    gram = document.createElement("canvas");
    gram.width = w; gram.height = h;
    gramG = gram.getContext("2d");
    gramG.fillStyle = "rgb(18,19,22)";
    gramG.fillRect(0, 0, w, h);
  }
  if (lutFor !== ice){ lut = palette(ice); lutFor = ice; }

  if (playing){
    const step = Math.max(1, Math.round(1.6 * dpr));
    gramG.globalCompositeOperation = "copy";
    gramG.drawImage(gram, -step, 0);
    gramG.globalCompositeOperation = "source-over";
    const col = gramG.createImageData(step, h);
    const bins = freq ? freq.length : 0;
    const fake = !live || !freq;
    if (fake) fakeSpectrum(snap);
    for (let y = 0; y < h; y++){
      const u = 1 - y / (h - 1);
      let v;
      if (fake) v = snap[Math.min(POINTS - 1, Math.floor(u * POINTS))] * .9;
      else {
        const f = 40 * Math.pow(400, u);
        const pos = f / nyq * bins;
        const i = Math.min(bins - 2, Math.floor(pos)), fr = pos - i;
        const d = freq[i] * (1 - fr) + freq[i + 1] * fr;
        const tilt = Math.max(0, 12 * Math.log10(Math.max(f, 300) / 300) / Math.log10(16000 / 300));
        v = clamp((d + tilt + 84) / 62);
      }
      const idx = Math.round(Math.pow(v, 1.15) * 255) * 3;
      for (let x = 0; x < step; x++){
        const o = (y * step + x) * 4;
        col.data[o] = lut[idx]; col.data[o + 1] = lut[idx + 1]; col.data[o + 2] = lut[idx + 2]; col.data[o + 3] = 255;
      }
    }
    gramG.putImageData(col, w - step, 0);
  }

  g.clearRect(0, 0, w, h);
  const r = 5 * dpr;
  g.save();
  rounded(g, 0, 0, w, h, r);
  g.clip();
  g.drawImage(gram, 0, 0);
  const fade = g.createLinearGradient(0, 0, w * .2, 0);
  fade.addColorStop(0, "rgba(18,19,22,1)");
  fade.addColorStop(1, "rgba(18,19,22,0)");
  g.fillStyle = fade;
  g.fillRect(0, 0, w * .2, h);
  g.fillStyle = `rgba(${ice},.55)`;
  g.fillRect(w - Math.max(1, dpr), 0, Math.max(1, dpr), h);

  g.font = `${6 * dpr}px ${fontFamily()}`;
  g.textAlign = "left";
  g.textBaseline = "middle";
  for (const [f, txt] of [[100, "100"], [1000, "1k"], [10000, "10k"]]){
    const y = (1 - Math.log(f / 40) / Math.log(400)) * (h - 1);
    g.fillStyle = `rgba(${SILK},.14)`;
    g.fillRect(0, y, w, Math.max(1, .5 * dpr));
    g.fillStyle = `rgba(${SILK},.5)`;
    g.fillText(txt, 5 * dpr, y - 5 * dpr);
  }
  g.restore();
  rounded(g, .5 * dpr, .5 * dpr, w - dpr, h - dpr, r);
  g.lineWidth = dpr;
  g.strokeStyle = "rgba(0,0,0,.85)";
  g.stroke();
  return playing;
}


const loud = { rate: 0, k: null, st: [[[0, 0, 0, 0], [0, 0, 0, 0]], [[0, 0, 0, 0], [0, 0, 0, 0]]],
  hist: [], m: -70, s: -70, mShow: -70, sShow: -70, pk: [{ v: -70, hold: -70, t: 0 }, { v: -70, hold: -70, t: 0 }] };

function kCoef(rate){
  const pi = Math.PI;
  let k = Math.tan(pi * 1681.974450955533 / rate), q = .7071752369554196;
  const vh = Math.pow(10, 3.999843853973347 / 20), vb = Math.pow(vh, .4996667741545416);
  let a0 = 1 + k / q + k * k;
  const shelf = [[(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
                 [2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]];
  k = Math.tan(pi * 38.13547087602444 / rate); q = .5003270373238773;
  a0 = 1 + k / q + k * k;
  const high = [[1, -2, 1], [2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]];
  return [shelf, high];
}

function kPower(buf, st, k){
  let sum = 0;
  for (let i = 0; i < buf.length; i++){
    let x = buf[i], y;
    for (let s = 0; s < 2; s++){
      const [b, a] = k[s], z = st[s];
      y = b[0] * x + b[1] * z[0] + b[2] * z[1] - a[0] * z[2] - a[1] * z[3];
      z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y;
      x = y;
    }
    sum += x * x;
  }
  return sum / buf.length;
}

const lufs = p => p > 0 ? -.691 + 10 * Math.log10(p) : -70;

const SEG = { "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg",
  "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg", "-": "g", " ": "" };
function seg7(g, x, y, dw, dh, ch, ice, dpr){
  const t = dw * .17, sl = dw * .12;
  const X = (px, py) => x + px + sl * (1 - py / dh);
  const bar = (ax, ay, bx, by) => {
    const horiz = ay === by;
    g.beginPath();
    if (horiz){
      g.moveTo(X(ax + t * .5, ay), ay); g.lineTo(X(ax + t, ay - t / 2), ay - t / 2);
      g.lineTo(X(bx - t, by - t / 2), by - t / 2); g.lineTo(X(bx - t * .5, by), by);
      g.lineTo(X(bx - t, by + t / 2), by + t / 2); g.lineTo(X(ax + t, ay + t / 2), ay + t / 2);
    } else {
      g.moveTo(X(ax, ay + t * .5), ay + t * .5); g.lineTo(X(ax + t / 2, ay + t), ay + t);
      g.lineTo(X(bx + t / 2, by - t), by - t); g.lineTo(X(bx, by - t * .5), by - t * .5);
      g.lineTo(X(bx - t / 2, by - t), by - t); g.lineTo(X(ax - t / 2, ay + t), ay + t);
    }
    g.closePath();
  };
  const m = dh / 2, segs = {
    a: [0, 0, dw, 0], b: [dw, 0, dw, m], c: [dw, m, dw, dh], d: [0, dh, dw, dh],
    e: [0, m, 0, dh], f: [0, 0, 0, m], g: [0, m, dw, m]
  };
  const lit = SEG[ch] || "";
  for (const [name, c] of Object.entries(segs)){
    bar(...c.map((v, i) => i % 2 ? y + v : v));
    if (lit.includes(name)){
      g.fillStyle = `rgba(${ice},.95)`;
      g.shadowColor = `rgba(${ice},.8)`;
      g.shadowBlur = 7 * dpr;
    } else {
      g.fillStyle = `rgba(${ice},.07)`;
      g.shadowBlur = 0;
    }
    g.fill();
  }
  g.shadowBlur = 0;
}

function readout(g, x, y, dh, text, ice, dpr){
  const dw = dh * .5, gap = dh * .2;
  let cx = x;
  for (const ch of text){
    if (ch === "."){
      const d = dh * .13;
      g.fillStyle = `rgba(${ice},.95)`;
      g.shadowColor = `rgba(${ice},.8)`; g.shadowBlur = 6 * dpr;
      g.fillRect(cx - gap * .35, y + dh - d * .75, d, d);
      g.shadowBlur = 0;
      cx += d + gap * .3;
      continue;
    }
    seg7(g, cx, y, dw, dh, ch, ice, dpr);
    cx += dw + gap;
  }
  return cx;
}

function ledBar(g, x, y, w, hh, dpr, ice, label, value, lo, hi, marker, warn, hot, peakHold){
  g.font = `${6.4 * dpr}px ${fontFamily()}`;
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.fillStyle = `rgba(${SILK},.55)`;
  g.fillText(label, x - 6 * dpr, y + hh / 2);
  const segW = 3 * dpr, gap = 1.2 * dpr, n = Math.max(8, Math.floor(w / (segW + gap)));
  const at = clamp((value - lo) / (hi - lo));
  for (let i = 0; i < n; i++){
    const u = (i + .5) / n, db = lo + u * (hi - lo);
    const col = db > hot ? RED : db > warn ? AMBER : ice;
    const on = u <= at;
    g.fillStyle = on ? `rgba(${col},.9)` : `rgba(${col},.08)`;
    g.fillRect(x + i * (segW + gap), y, segW, hh);
  }
  if (peakHold !== undefined && peakHold > lo){
    const u = clamp((peakHold - lo) / (hi - lo)), i = Math.min(n - 1, Math.floor(u * n));
    g.fillStyle = `rgba(${peakHold > hot ? RED : peakHold > warn ? AMBER : "255,255,255"},.95)`;
    g.fillRect(x + i * (segW + gap), y - dpr, segW, hh + 2 * dpr);
  }
  if (marker !== undefined){
    const mx = x + clamp((marker - lo) / (hi - lo)) * n * (segW + gap);
    g.fillStyle = "rgba(255,255,255,.85)";
    g.fillRect(mx - .5 * dpr, y - 3 * dpr, dpr, hh + 6 * dpr);
  }
}

function drawLoud(g, w, h, dpr, ice, input){
  const { left, right, live, playing, rate } = input;
  if (playing && !live) fakeStereo(left, right);
  const now = performance.now();
  if (loud.rate !== rate){ loud.rate = rate; loud.k = kCoef(rate || 44100); }

  if (playing){
    const p = kPower(left, loud.st[0], loud.k) + kPower(right, loud.st[1], loud.k);
    loud.hist.push({ t: now, p });
    while (loud.hist.length && now - loud.hist[0].t > 3000) loud.hist.shift();
    const win = ms => { let s = 0, c = 0; for (const e of loud.hist) if (now - e.t <= ms){ s += e.p; c++; } return c ? s / c : 0; };
    loud.m = lufs(win(400));
    loud.s = lufs(win(3000));
    [left, right].forEach((b, i) => {
      const d = dbOf(peak(b)), pk = loud.pk[i];
      pk.v = Math.max(d, pk.v - 1.2);
      if (d >= pk.hold || now - pk.t > 1500){ pk.hold = d; pk.t = now; }
    });
  } else {
    loud.hist.length = 0;
    loud.m = Math.max(-70, loud.m - 2); loud.s = Math.max(-70, loud.s - 1);
    for (const pk of loud.pk){ pk.v = Math.max(-70, pk.v - 2); pk.hold = Math.max(-70, pk.hold - 2); }
  }
  loud.mShow += (loud.m - loud.mShow) * .35;
  loud.sShow += (loud.s - loud.sShow) * .2;

  g.clearRect(0, 0, w, h);
  const pad = 6 * dpr;

  const dh = Math.min(h * .44, w * .09);
  const txt = loud.mShow > -59.9 ? (loud.mShow >= 0 ? " " : "-") + Math.abs(loud.mShow).toFixed(1).padStart(4, " ") : "--.-";
  const rx = pad + 4 * dpr, ry = h * .5 - dh * .62;
  const end = readout(g, rx, ry, dh, txt, ice, dpr);
  g.font = `600 ${7.4 * dpr}px ${fontFamily()}`;
  g.textAlign = "left";
  g.textBaseline = "top";
  g.fillStyle = `rgba(${ice},.8)`;
  g.fillText("LUFS", end + 2 * dpr, ry);
  g.font = `${6.2 * dpr}px ${fontFamily()}`;
  g.fillStyle = `rgba(${SILK},.5)`;
  g.fillText("MOMENTARY", end + 2 * dpr, ry + 11 * dpr);
  g.textBaseline = "top";
  g.fillStyle = `rgba(${SILK},.55)`;
  const st = loud.sShow > -59.9 ? loud.sShow.toFixed(1).replace("-", "−") : "—";
  g.fillText(`SHORT ${st}   ·   TARGET −14`, rx, ry + dh + 7 * dpr);

  const bx = Math.max(end + 70 * dpr, w * .44), bw = w - bx - pad - 4 * dpr;
  if (bw > 80 * dpr){
    const hh = Math.max(4 * dpr, h * .06), rows = [h * .2, h * .37, h * .58, h * .75];
    ledBar(g, bx, rows[0], bw, hh, dpr, ice, "M", loud.mShow, -40, 0, -14, -9, -1);
    ledBar(g, bx, rows[1], bw, hh, dpr, ice, "S", loud.sShow, -40, 0, -14, -9, -1);
    ledBar(g, bx, rows[2], bw, hh, dpr, ice, "L", loud.pk[0].v, -40, 0, undefined, -6, -1, loud.pk[0].hold);
    ledBar(g, bx, rows[3], bw, hh, dpr, ice, "R", loud.pk[1].v, -40, 0, undefined, -6, -1, loud.pk[1].hold);
    g.font = `${5.8 * dpr}px ${fontFamily()}`;
    g.textAlign = "center";
    g.textBaseline = "top";
    for (const db of [-40, -30, -20, -14, -10, -6, 0]){
      const x = bx + (db + 40) / 40 * bw;
      g.fillStyle = db === -14 ? `rgba(${ice},.8)` : `rgba(${SILK},.42)`;
      g.fillText(String(db), x, rows[3] + hh + 4 * dpr);
    }
  }
  return playing || loud.mShow > -60 || loud.pk.some(p => p.v > -60);
}


export const CANVAS_METERS = ["needle", "scope", "ridge", "eye", "osc", "gram", "loud"];

let drawn = 0;
export function meterReadings(){
  return {
    frames: drawn,
    needles: needles.map(n => ({ p: n.p, led: n.led })),
    eyes: eyes.map(e => e.v),
    corr, bal, oscGain,
    ridge: Array.from(ridges[ridgeHead]),
    loud: { m: loud.m, s: loud.s, pk: loud.pk.map(p => p.v), hold: loud.pk.map(p => p.hold) }
  };
}

export function drawMeter(mode, g, w, h, dpr, ice, input){
  drawn++;
  let moving = false;
  if (mode === "needle") moving = drawNeedles(g, w, h, dpr, ice, input);
  else if (mode === "scope") moving = drawScope(g, w, h, dpr, ice, input);
  else if (mode === "ridge") moving = drawRidges(g, w, h, dpr, ice, input);
  else if (mode === "eye") moving = drawEyes(g, w, h, dpr, ice, input);
  else if (mode === "osc") moving = drawOsc(g, w, h, dpr, ice, input);
  else if (mode === "gram") moving = drawGram(g, w, h, dpr, ice, input);
  else if (mode === "loud") moving = drawLoud(g, w, h, dpr, ice, input);
  if (drawCaption(g, w, h, dpr, ice)) moving = true;
  return moving;
}
