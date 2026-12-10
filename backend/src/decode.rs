use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{Decoder, DecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::{Time, TimeBase};

struct Akis {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    rate: u32,
    kanal: u16,
    dur: f64,
    tb: Option<TimeBase>,
}

fn ac(path: &str) -> Option<Akis> {
    if crate::media::kind_of(Path::new(path)).is_none() || !Path::new(path).is_file() { return None; }
    let file = File::open(path).ok()?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let fmt_opts = FormatOptions {
        enable_gapless: true,
        ..Default::default()
    };

    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &fmt_opts, &MetadataOptions::default())
        .ok()?;

    let format = probed.format;
    let track = format.default_track()?;
    let track_id = track.id;
    let params = track.codec_params.clone();

    let rate = params.sample_rate.unwrap_or(44_100);
    let kanal = params.channels.map(|c| c.count() as u16).unwrap_or(2);
    if !(1..=768_000).contains(&rate) || !(1..=8).contains(&kanal) { return None; }

    let dur = match (params.n_frames, params.time_base) {
        (Some(n), Some(tb)) => {
            let t = tb.calc_time(n);
            t.seconds as f64 + t.frac
        }
        _ => 0.0,
    };

    let decoder = symphonia::default::get_codecs()
        .make(&params, &DecoderOptions::default())
        .ok()?;

    Some(Akis {
        format,
        decoder,
        track_id,
        rate,
        kanal,
        dur,
        tb: params.time_base,
    })
}

fn sonraki(a: &mut Akis, out: &mut Vec<i16>) -> bool {
    let began = std::time::Instant::now();
    for _ in 0..4096 {
        if began.elapsed() > std::time::Duration::from_secs(2) { return false; }
        let packet = match a.format.next_packet() {
            Ok(p) => p,
            Err(_) => return false,
        };
        if packet.track_id() != a.track_id {
            continue;
        }
        match a.decoder.decode(&packet) {
            Ok(buf) => {
                let spec = *buf.spec();
                let kap = buf.capacity() as u64;
                if spec.rate != a.rate || spec.channels.count() != a.kanal as usize
                    || kap > 1_048_576 { return false; }
                if kap == 0 {
                    continue;
                }
                let mut sb = SampleBuffer::<i16>::new(kap, spec);
                sb.copy_interleaved_ref(buf);
                out.extend_from_slice(sb.samples());
                return true;
            }
            Err(SymError::DecodeError(_)) => continue,
            Err(_) => return false,
        }
    }
    false
}

#[derive(serde::Serialize, Default, Clone, Debug)]
pub struct Probe {
    pub ok: bool,
    pub dur: f64,
    pub codec: String,
    pub sampling: u32,
    pub channels: u32,
    pub depth: u32,
}

pub fn probe_info(path: &str) -> Probe {
    let mut out = Probe::default();
    if crate::media::kind_of(Path::new(path)).is_none() || !Path::new(path).is_file() { return out; }

    let file = match File::open(path) {
        Ok(f) => f,
        Err(_) => return out,
    };
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = match symphonia::default::get_probe().format(
        &hint,
        mss,
        &FormatOptions::default(),
        &MetadataOptions::default(),
    ) {
        Ok(p) => p,
        Err(_) => return out,
    };

    let track = match probed.format.default_track() {
        Some(t) => t,
        None => return out,
    };
    let p = &track.codec_params;

    out.sampling = p.sample_rate.unwrap_or(0);
    out.channels = p.channels.map(|c| c.count() as u32).unwrap_or(0);
    out.depth = p.bits_per_sample.unwrap_or(0);

    if let (Some(n), Some(tb)) = (p.n_frames, p.time_base) {
        let t = tb.calc_time(n);
        out.dur = t.seconds as f64 + t.frac;
    }

    out.codec = format!("{:?}", p.codec);
    out.ok = out.dur > 0.0 || out.sampling > 0;
    out
}

pub fn dur_estimate(path: &str, kbit: u32) -> f64 {
    if kbit == 0 {
        return 0.0;
    }
    let boyut = match std::fs::metadata(path) {
        Ok(m) => m.len(),
        Err(_) => return 0.0,
    };
    (boyut as f64 * 8.0) / (kbit as f64 * 1000.0)
}

pub fn dec_probe(path: String) -> Probe {
    probe_info(&path)
}

const UZUN_SINIR: f64 = 900.0;

static ONBELLEK: Mutex<Option<HashMap<String, Vec<u8>>>> = Mutex::new(None);
static SIRA: Mutex<()> = Mutex::new(());

fn anahtar(path: &str, kova: usize) -> String {
    let (boyut, degisim) = std::fs::metadata(path)
        .map(|m| {
            let t = m
                .modified()
                .ok()
                .and_then(|x| x.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|x| x.as_secs())
                .unwrap_or(0);
            (m.len(), t)
        })
        .unwrap_or((0, 0));
    format!("{}|{}|{}|{}", path, boyut, degisim, kova)
}

static LOUD_CACHE: Mutex<Option<HashMap<String, (f64, f64)>>> = Mutex::new(None);
static LOUD_SIRA: Mutex<()> = Mutex::new(());

fn k_weighting(rate: f64) -> [([f64; 3], [f64; 2]); 2] {
    let pi = std::f64::consts::PI;
    let (f0, g, q) = (1681.974450955533, 3.999843853973347, 0.7071752369554196);
    let k = (pi * f0 / rate).tan();
    let vh = 10f64.powf(g / 20.0);
    let vb = vh.powf(0.4996667741545416);
    let a0 = 1.0 + k / q + k * k;
    let shelf = (
        [(vh + vb * k / q + k * k) / a0, 2.0 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
        [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
    );
    let (f0, q) = (38.13547087602444, 0.5003270373238773);
    let k = (pi * f0 / rate).tan();
    let a0 = 1.0 + k / q + k * k;
    let high = ([1.0, -2.0, 1.0], [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0]);
    [shelf, high]
}

fn biquad(s: &mut [f64; 4], (b, a): &([f64; 3], [f64; 2]), x: f64) -> f64 {
    let y = b[0] * x + b[1] * s[0] + b[2] * s[1] - a[0] * s[2] - a[1] * s[3];
    s[1] = s[0];
    s[0] = x;
    s[3] = s[2];
    s[2] = y;
    y
}

pub fn loudness(path: &str) -> Option<(f64, f64)> {
    let key = anahtar(path, 0);
    let cached = || LOUD_CACHE.lock().ok().and_then(|g| g.as_ref().and_then(|m| m.get(&key).copied()));
    if let Some(v) = cached() {
        return Some(v);
    }
    let _sira = LOUD_SIRA.lock().ok()?;
    if let Some(v) = cached() {
        return Some(v);
    }

    let mut a = ac(path)?;
    if !a.dur.is_finite() || a.dur > UZUN_SINIR {
        return None;
    }
    let kanal = a.kanal.max(1) as usize;
    let filters = k_weighting(a.rate as f64);
    let mut state = vec![[0f64; 4]; kanal * 2];
    let sub_len = ((a.rate as f64) * 0.1).round().max(1.0) as usize;
    let (mut acc, mut in_sub) = (0f64, 0usize);
    let mut subs: Vec<f64> = Vec::new();
    let mut peak = 0i32;
    let began = std::time::Instant::now();
    let mut raw: Vec<i16> = Vec::new();

    loop {
        if began.elapsed() > std::time::Duration::from_secs(40) {
            return None;
        }
        raw.clear();
        if !sonraki(&mut a, &mut raw) {
            break;
        }
        for frame in raw.chunks_exact(kanal) {
            let mut e = 0f64;
            for (c, &v) in frame.iter().enumerate() {
                peak = peak.max((v as i32).abs());
                let y = biquad(&mut state[c * 2], &filters[0], v as f64 / 32768.0);
                let y = biquad(&mut state[c * 2 + 1], &filters[1], y);
                e += y * y;
            }
            if kanal == 1 {
                e *= 2.0;
            }
            acc += e;
            in_sub += 1;
            if in_sub == sub_len {
                subs.push(acc);
                acc = 0.0;
                in_sub = 0;
            }
        }
    }
    if subs.len() < 4 {
        return None;
    }

    let lk = |z: f64| -0.691 + 10.0 * z.log10();
    let blocks: Vec<f64> = subs.windows(4).map(|w| w.iter().sum::<f64>() / (4 * sub_len) as f64).collect();
    let above: Vec<f64> = blocks.into_iter().filter(|&z| z > 0.0 && lk(z) > -70.0).collect();
    if above.is_empty() {
        return None;
    }
    let gate = lk(above.iter().sum::<f64>() / above.len() as f64) - 10.0;
    let kept: Vec<f64> = above.into_iter().filter(|&z| lk(z) > gate).collect();
    if kept.is_empty() {
        return None;
    }
    let result = (lk(kept.iter().sum::<f64>() / kept.len() as f64), peak.min(32767) as f64 / 32767.0);

    if let Ok(mut g) = LOUD_CACHE.lock() {
        let m = g.get_or_insert_with(HashMap::new);
        if m.len() >= 4096 {
            m.clear();
        }
        m.insert(key, result);
    }
    Some(result)
}

pub fn wave_peaks(path: String, buckets: usize, dur: f64) -> Vec<u8> {
    let kova = buckets.clamp(32, 2000);

    if !dur.is_finite() || dur < 0.0 || dur > UZUN_SINIR {
        return Vec::new();
    }

    let k = anahtar(&path, kova);
    if let Ok(g) = ONBELLEK.lock() {
        if let Some(v) = g.as_ref().and_then(|m| m.get(&k)) {
            return v.clone();
        }
    }

    let _kilit = match SIRA.try_lock() {
        Ok(g) => g,
        Err(_) => return Vec::new(),
    };

    if let Ok(g) = ONBELLEK.lock() {
        if let Some(v) = g.as_ref().and_then(|m| m.get(&k)) {
            return v.clone();
        }
    }

    let mut a = match ac(&path) {
        Some(a) => a,
        None => return Vec::new(),
    };
    if !a.dur.is_finite() || a.dur > UZUN_SINIR { return Vec::new(); }
    let began = std::time::Instant::now();
    let max_frames = (UZUN_SINIR * a.rate as f64) as u64;

    let kanal = a.kanal.max(1) as usize;
    let mut tepe = vec![0u8; kova];
    let mut toplam_ornek: u64 = 0;
    let beklenen: u64 = if a.dur > 0.0 {
        (a.dur * a.rate as f64) as u64
    } else {
        0
    };

    let mut raw: Vec<i16> = Vec::new();
    let mut biriken: Vec<u8> = Vec::new();
    let mut kova_tepe: i32 = 0;
    let mut kova_sayac: u64 = 0;
    let kova_boy: u64 = if beklenen > 0 {
        (beklenen / kova as u64).max(1)
    } else {
        0
    };

    loop {
        if began.elapsed() > std::time::Duration::from_secs(8) || toplam_ornek > max_frames {
            return Vec::new();
        }
        raw.clear();
        if !sonraki(&mut a, &mut raw) {
            break;
        }

        let mut i = 0usize;
        while i < raw.len() {
            let mut en = 0i32;
            for c in 0..kanal {
                if i + c < raw.len() {
                    let v = (raw[i + c] as i32).abs();
                    if v > en {
                        en = v;
                    }
                }
            }
            i += kanal;
            toplam_ornek += 1;

            if en > kova_tepe {
                kova_tepe = en;
            }
            kova_sayac += 1;

            if kova_boy > 0 {
                if kova_sayac >= kova_boy {
                    let idx = (toplam_ornek.saturating_sub(1) / kova_boy) as usize;
                    if idx < kova {
                        tepe[idx] = ((kova_tepe.min(32767) * 255) / 32767) as u8;
                    }
                    kova_tepe = 0;
                    kova_sayac = 0;
                }
            } else {
                if kova_sayac >= 4096 {
                    biriken.push(((kova_tepe.min(32767) * 255) / 32767) as u8);
                    kova_tepe = 0;
                    kova_sayac = 0;
                }
            }
        }
    }

    if kova_boy > 0 && kova_sayac > 0 && toplam_ornek > 0 {
        let idx = ((toplam_ornek - 1) / kova_boy) as usize;
        if idx < kova {
            tepe[idx] = tepe[idx].max(((kova_tepe.min(32767) * 255) / 32767) as u8);
        }
    }

    if kova_boy == 0 && kova_sayac > 0 {
        biriken.push(((kova_tepe.min(32767) * 255) / 32767) as u8);
    }
    let out = if kova_boy > 0 {
        tepe
    } else if biriken.is_empty() {
        Vec::new()
    } else {
        let mut o = vec![0u8; kova];
        let adim = biriken.len() as f64 / kova as f64;
        for j in 0..kova {
            let head = (j as f64 * adim) as usize;
            let son = (((j + 1) as f64 * adim) as usize).min(biriken.len());
            let mut m = 0u8;
            for x in head..son.max(head + 1) {
                if x < biriken.len() && biriken[x] > m {
                    m = biriken[x];
                }
            }
            o[j] = m;
        }
        o
    };

    if out.iter().any(|&v| v > 2) {
        if let Ok(mut g) = ONBELLEK.lock() {
            let m = g.get_or_insert_with(HashMap::new);
            if m.len() > 300 {
                m.clear();
            }
            m.insert(k, out.clone());
        }
        out
    } else {
        Vec::new()
    }
}

pub struct WavStream {
    a: Akis,
    skip: usize,
    kuyruk: Vec<u8>,
    yer: usize,
    kalan: usize,
    bitti: bool,
}

impl Read for WavStream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if buf.is_empty() { return Ok(0); }
        loop {
            if self.yer < self.kuyruk.len() {
                let n = (self.kuyruk.len() - self.yer).min(buf.len());
                buf[..n].copy_from_slice(&self.kuyruk[self.yer..self.yer + n]);
                self.yer += n;
                if self.yer >= self.kuyruk.len() {
                    self.kuyruk.clear();
                    self.yer = 0;
                }
                return Ok(n);
            }
            if self.kalan == 0 {
                self.bitti = true;
                return Ok(0);
            }
            if self.bitti {
                let n = self.kalan.min(buf.len());
                buf[..n].fill(0);
                self.kalan -= n;
                return Ok(n);
            }

            let mut raw: Vec<i16> = Vec::new();
            if !sonraki(&mut self.a, &mut raw) {
                self.bitti = true;
                continue;
            }
            if self.skip > 0 {
                let n = self.skip.min(raw.len());
                raw.drain(..n);
                self.skip -= n;
            }

            let samples = raw.len().min(self.kalan / 2);
            self.kuyruk.reserve(samples * 2);
            for v in raw.into_iter().take(samples) {
                self.kuyruk.extend_from_slice(&v.to_le_bytes());
            }
            self.kalan = self.kalan.saturating_sub(samples * 2);
        }
    }
}

fn wav_baslik(rate: u32, kanal: u16, data: u32) -> Vec<u8> {
    let blok = kanal * 2;
    let bps = rate * blok as u32;
    let mut h = Vec::with_capacity(44);
    h.extend_from_slice(b"RIFF");
    h.extend_from_slice(&(data.saturating_add(36)).to_le_bytes());
    h.extend_from_slice(b"WAVEfmt ");
    h.extend_from_slice(&16u32.to_le_bytes());
    h.extend_from_slice(&1u16.to_le_bytes());
    h.extend_from_slice(&kanal.to_le_bytes());
    h.extend_from_slice(&rate.to_le_bytes());
    h.extend_from_slice(&bps.to_le_bytes());
    h.extend_from_slice(&blok.to_le_bytes());
    h.extend_from_slice(&16u16.to_le_bytes());
    h.extend_from_slice(b"data");
    h.extend_from_slice(&data.to_le_bytes());
    h
}

pub fn wav_stream(path: &str, start: f64, toplam: f64) -> Option<(WavStream, usize)> {
    if !start.is_finite() || start < 0.0 || !toplam.is_finite() || toplam < 0.0 { return None; }
    let mut a = ac(path)?;
    let mut skip = 0usize;

    if start > 0.05 {
        let seeked = a.format
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time: Time::from(start),
                    track_id: Some(a.track_id),
                },
            )
            .ok()?;
        a.decoder.reset();
        if let Some(tb) = a.tb {
            let t = tb.calc_time(seeked.required_ts.saturating_sub(seeked.actual_ts));
            let frames = ((t.seconds as f64 + t.frac) * a.rate as f64).round() as usize;
            skip = frames.min(a.rate as usize * 10) * a.kanal.max(1) as usize;
        }
    }

    let sure = if toplam > 0.0 { toplam } else { a.dur };
    if !sure.is_finite() || sure <= 0.0 || start >= sure {
        return None;
    }
    let rest = (sure - start).max(0.0);

    let blok = a.kanal.max(1) as u32 * 2;
    let n = rest * a.rate as f64 * blok as f64;
    let limit = u32::MAX - 64;
    let data = ((n.min(limit as f64) as u32) / blok) * blok;

    let head = wav_baslik(a.rate, a.kanal, data);
    let toplam_bayt = head.len() + data as usize;

    Some((
        WavStream {
            a,
            skip,
            kuyruk: head,
            yer: 0,
            kalan: data as usize,
            bitti: false,
        },
        toplam_bayt,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine_wav(path: &std::path::Path, freq: f64, amp: f64, secs: f64, channels: u16) {
        let rate = 48000u32;
        let frames = (rate as f64 * secs) as u32;
        let block = 2 * channels as u32;
        let data_len = frames * block;
        let mut b: Vec<u8> = Vec::with_capacity(44 + data_len as usize);
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&(36 + data_len).to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&channels.to_le_bytes());
        b.extend_from_slice(&rate.to_le_bytes());
        b.extend_from_slice(&(rate * block).to_le_bytes());
        b.extend_from_slice(&(block as u16).to_le_bytes());
        b.extend_from_slice(&16u16.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&data_len.to_le_bytes());
        for i in 0..frames {
            let v = (amp * (2.0 * std::f64::consts::PI * freq * i as f64 / rate as f64).sin() * 32767.0) as i16;
            for _ in 0..channels {
                b.extend_from_slice(&v.to_le_bytes());
            }
        }
        std::fs::write(path, b).unwrap();
    }

    #[test]
    fn wav_stream_fills_the_declared_length() {
        let dir = std::env::temp_dir().join(format!("khx-wav-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let tone = dir.join("short.wav");
        sine_wav(&tone, 440.0, 0.1, 1.0, 2);
        let (mut stream, declared) = wav_stream(tone.to_str().unwrap(), 0.0, 1.5).expect("stream");
        let mut out = Vec::new();
        stream.read_to_end(&mut out).unwrap();
        assert_eq!(out.len(), declared);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn loudness_of_reference_sine() {
        let dir = std::env::temp_dir().join(format!("khx-loud-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let loud = dir.join("tone-20.wav");
        let soft = dir.join("tone-30.wav");
        let mono = dir.join("tone-20-mono.wav");
        sine_wav(&loud, 997.0, 0.1, 5.0, 2);
        sine_wav(&soft, 997.0, 10f64.powf(-30.0 / 20.0), 5.0, 2);
        sine_wav(&mono, 997.0, 0.1, 5.0, 1);

        let (l, p) = loudness(loud.to_str().unwrap()).expect("measured");
        assert!((l + 20.0).abs() < 0.3, "loud tone read {l} LUFS");
        assert!((p - 0.1).abs() < 0.01, "peak {p}");
        let (s, _) = loudness(soft.to_str().unwrap()).expect("measured");
        assert!((s + 30.0).abs() < 0.3, "soft tone read {s} LUFS");
        let (m, _) = loudness(mono.to_str().unwrap()).expect("measured");
        assert!((m - l).abs() < 0.05, "mono tone read {m} LUFS, stereo {l}");

        std::fs::remove_dir_all(&dir).ok();
    }
}
