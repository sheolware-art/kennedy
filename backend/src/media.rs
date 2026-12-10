use base64::{engine::general_purpose::STANDARD, Engine as _};
use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{Tag, TagExt, TagType};
use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use walkdir::WalkDir;
use std::time::{Duration, Instant};

static SCAN_LOCK: Mutex<()> = Mutex::new(());
static TAG_WRITE_LOCK: Mutex<()> = Mutex::new(());

const MAX_IMAGE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_CACHED_COVER_BYTES: usize = 2 * 1024 * 1024;
const MAX_SCAN_FILES: usize = 10_000;
const MAX_LYRICS_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LYRICS_LINES: usize = 10_000;
const MAX_PLAYLIST_BYTES: u64 = 8 * 1024 * 1024;
const MAX_PLAYLIST_ENTRIES: usize = 10_000;
const MAX_TAG_BYTES: usize = 4096;

pub const AUDIO_EXT: &[&str] = &[
    "mp3", "m4a", "m4b", "aac", "flac", "wav", "ogg", "oga", "opus", "aif", "aiff", "alac",
];
pub const VIDEO_EXT: &[&str] = &["mp4", "m4v", "mkv", "webm", "mov", "avi"];

pub fn kind_of(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    if AUDIO_EXT.contains(&ext.as_str()) {
        Some("audio")
    } else if VIDEO_EXT.contains(&ext.as_str()) {
        Some("video")
    } else {
        None
    }
}

fn unique_files(files: &mut Vec<PathBuf>) {
    let mut chosen: std::collections::HashMap<PathBuf, usize> = std::collections::HashMap::new();
    let mut keep = vec![true; files.len()];
    for (i, p) in files.iter().enumerate() {
        let real = p.canonicalize().unwrap_or_else(|_| p.clone());
        match chosen.get(&real).copied() {
            None => {
                chosen.insert(real, i);
            }
            Some(j) if !is_link(p) && is_link(&files[j]) => {
                keep[j] = false;
                chosen.insert(real, i);
            }
            Some(_) => keep[i] = false,
        }
    }
    let mut i = 0;
    files.retain(|_| {
        i += 1;
        keep[i - 1]
    });
}

fn is_link(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink())
}

fn resource_fork(path: &Path) -> bool {
    path.file_name().is_some_and(|n| n.to_string_lossy().starts_with("._"))
}

#[derive(Serialize, Default)]
pub struct ScanResult {
    pub tracks: Vec<TrackDto>,
    pub truncated: bool,
}

pub fn scan_paths(paths: Vec<String>) -> ScanResult {
    let _scan = match SCAN_LOCK.try_lock() { Ok(g) => g, Err(_) => return ScanResult::default() };
    let started = Instant::now();
    let deadline = Duration::from_secs(90);
    let mut files: Vec<PathBuf> = Vec::new();

    for p in paths {
        if files.len() >= MAX_SCAN_FILES || started.elapsed() >= deadline {
            break;
        }
        let path = PathBuf::from(p);
        if path.is_dir() {
            for entry in WalkDir::new(&path)
                .follow_links(true)
                .max_depth(12)
                .into_iter()
                .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
                .filter_map(|e| e.ok())
            {
                if started.elapsed() >= deadline { break; }
                if entry.file_type().is_file() && kind_of(entry.path()).is_some() {
                    files.push(entry.into_path());
                    if files.len() >= MAX_SCAN_FILES {
                        break;
                    }
                }
            }
        } else if path.is_file() && kind_of(&path).is_some() && !resource_fork(&path) {
            files.push(path);
        }
    }

    let hit_limit=files.len()>=MAX_SCAN_FILES||started.elapsed()>=deadline;
    files.sort();
    files.dedup();
    unique_files(&mut files);

    if files.len() < 8 {
        let tracks: Vec<_> = files.iter().take_while(|_| started.elapsed() < deadline).map(|p| read_track(p)).collect();
        return ScanResult { truncated: hit_limit || started.elapsed() >= deadline || tracks.len() < files.len(), tracks };
    }

    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .clamp(1, 4);
    let chunk_size = (files.len() + workers - 1) / workers;

    let tracks = std::thread::scope(|scope| {
        let jobs: Vec<_> = files
            .chunks(chunk_size)
            .map(|chunk| {
                scope.spawn(move || chunk.iter().take_while(|_| started.elapsed() < deadline).map(|p| read_track(p)).collect::<Vec<_>>())
            })
            .collect();
        let mut out = Vec::with_capacity(files.len());
        for job in jobs {
            if let Ok(mut part) = job.join() {
                out.append(&mut part);
            }
        }
        out
    });
    ScanResult { truncated: hit_limit || started.elapsed() >= deadline || tracks.len() < files.len(), tracks }
}

#[derive(Serialize, Clone, Debug)]
pub struct TrackDto {
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub dur: f64,
    #[serde(rename = "durText")]
    pub dur_text: String,
    pub folder: String,
    pub kind: String,
    pub fmt: String,
    pub rate: String,
    pub bitrate: u32,
}

fn mmss(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    format!("{}:{:02}", s / 60, s % 60)
}

fn guess_from_name(stem: &str) -> (String, String) {
    let base = stem.replace('_', " ");
    for sep in [" - ", " – ", " — "] {
        if let Some((a, b)) = base.split_once(sep) {
            let (a, b) = (a.trim(), b.trim());
            if !a.is_empty() && !b.is_empty() {
                return (a.to_string(), b.to_string());
            }
        }
    }
    ("LOCAL FILE".to_string(), base.trim().to_string())
}

fn codec_name(ext: &str) -> String {
    match ext {
        "mp3" => "MP3",
        "m4a" => "M4A",
        "m4b" => "M4B",
        "alac" => "ALAC",
        "aac" => "AAC",
        "flac" => "FLAC",
        "wav" => "WAV",
        "ogg" | "oga" => "VORBIS",
        "opus" => "OPUS",
        "aif" | "aiff" => "AIFF",
        other => return other.to_uppercase(),
    }
    .to_string()
}

fn rate_label(depth: Option<u8>, rate: Option<u32>) -> String {
    let khz = rate.map(|r| {
        let v = r as f64 / 1000.0;
        if (v.fract() * 10.0).round() == 0.0 {
            format!("{:.0} kHz", v)
        } else {
            format!("{:.1} kHz", v)
        }
    });
    match (depth, khz) {
        (Some(d), Some(k)) => format!("{} bit · {}", d, k),
        (None, Some(k)) => k,
        (Some(d), None) => format!("{} bit", d),
        _ => String::new(),
    }
}

pub fn read_track(path: &Path) -> TrackDto {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let folder = path
        .parent()
        .and_then(|p| p.file_name())
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();

    let (guess_artist, guess_title) = guess_from_name(&stem);

    let mut dto = TrackDto {
        path: path.to_string_lossy().to_string(),
        title: guess_title,
        artist: guess_artist,
        album: if folder.is_empty() {
            "LOCAL FILES".to_string()
        } else {
            folder.clone()
        },
        dur: 0.0,
        dur_text: "0:00".to_string(),
        folder: folder.clone(),
        kind: kind_of(path).unwrap_or("audio").to_string(),
        fmt: codec_name(&ext),
        rate: String::new(),
        bitrate: 0,
    };

    if dto.kind == "video" {
        dto.fmt = ext.to_uppercase();
        return dto;
    }

    let mut tagged_title = false;
    let mut tagged_artist = false;
    let mut tagged_album = false;

    if let Some(tagged) = read_tagged(path) {
        let props = tagged.properties();

        let secs = props.duration().as_secs_f64();
        if secs.is_finite() && secs > 0.0 {
            dto.dur = secs;
            dto.dur_text = mmss(secs);
        }
        dto.bitrate = props
            .audio_bitrate()
            .or_else(|| props.overall_bitrate())
            .unwrap_or(0);
        dto.fmt = codec_name(&ext);
        dto.rate = rate_label(props.bit_depth(), props.sample_rate());

        let mut e_title: Option<String> = None;
        let mut e_artist: Option<String> = None;
        let mut e_album: Option<String> = None;

        for tag in tagged.tags() {
            if e_title.is_none() {
                if let Some(v) = tag.title() {
                    let v = v.trim().to_string();
                    if !v.is_empty() {
                        e_title = Some(v);
                    }
                }
            }
            if e_artist.is_none() {
                if let Some(v) = tag.artist() {
                    let v = v.trim().to_string();
                    if !v.is_empty() {
                        e_artist = Some(v);
                    }
                }
            }
            if e_album.is_none() {
                if let Some(v) = tag.album() {
                    let v = v.trim().to_string();
                    if !v.is_empty() {
                        e_album = Some(v);
                    }
                }
            }
        }

        if let Some(v) = e_title {
            dto.title = v;
            tagged_title = true;
        }
        if let Some(v) = e_artist {
            dto.artist = v;
            tagged_artist = true;
        }
        if let Some(v) = e_album {
            dto.album = v;
            tagged_album = true;
        }
    }

    if !(tagged_title && tagged_artist && tagged_album) {
        if let Some(h) = raw_id3(path) {
            if !tagged_title {
                if let Some(v) = h.title {
                    dto.title = v;
                }
            }
            if !tagged_artist {
                if let Some(v) = h.artist {
                    dto.artist = v;
                }
            }
            if !tagged_album {
                if let Some(v) = h.album {
                    dto.album = v;
                }
            }
        }
    }

    if dto.dur <= 0.0 && dto.bitrate > 0 {
        let d = crate::decode::dur_estimate(&dto.path, dto.bitrate);
        if d > 0.0 {
            dto.dur = d;
            dto.dur_text = mmss(d);
        }
    }

    if dto.dur <= 0.0 || dto.rate.is_empty() {
        let b = crate::decode::probe_info(&dto.path);
        if b.dur > 0.0 {
            dto.dur = b.dur;
            dto.dur_text = mmss(b.dur);
        }
        if dto.rate.is_empty() && b.sampling > 0 {
            dto.rate = rate_label(
                if b.depth > 0 {
                    Some(b.depth as u8)
                } else {
                    None
                },
                Some(b.sampling),
            );
        }
    }

    if dto.bitrate == 0 && dto.dur > 0.0 {
        if let Ok(md) = std::fs::metadata(&dto.path) {
            let kbps = (md.len() as f64 * 8.0) / dto.dur / 1000.0;
            if kbps.is_finite() && kbps > 0.0 && kbps < 100_000.0 {
                dto.bitrate = kbps.round() as u32;
            }
        }
    }

    for text in [&mut dto.title, &mut dto.artist, &mut dto.album] {
        if text.len() > MAX_TAG_BYTES {
            let mut end = MAX_TAG_BYTES;
            while !text.is_char_boundary(end) { end -= 1; }
            text.truncate(end);
        }
    }
    dto
}

pub fn sniff_mime(b: &[u8]) -> &'static str {
    if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if b.starts_with(&[0xFF, 0xD8]) {
        "image/jpeg"
    } else if b.starts_with(b"GIF8") {
        "image/gif"
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        "image/webp"
    } else if b.starts_with(b"BM") {
        "image/bmp"
    } else {
        "application/octet-stream"
    }
}

fn data_url(bytes: &[u8]) -> String {
    format!(
        "data:{};base64,{}",
        sniff_mime(bytes),
        STANDARD.encode(bytes)
    )
}

fn dir_cover(dir: &Path) -> Option<Vec<u8>> {
    const NAMES: &[&str] = &["cover", "folder", "front", "album", "albumart", "artwork"];
    const EXTS: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp"];

    let mut fallback: Option<std::path::PathBuf> = None;

    for entry in std::fs::read_dir(dir).ok()?.take(10_000).flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }

        let stem = match p.file_stem() {
            Some(s) => s.to_string_lossy().to_lowercase(),
            None => continue,
        };
        let ext = match p.extension() {
            Some(s) => s.to_string_lossy().to_lowercase(),
            None => continue,
        };

        if !EXTS.contains(&ext.as_str()) {
            continue;
        }

        if NAMES.contains(&stem.as_str()) {
            if let Some(b) = crate::limits::read_file(&p, MAX_IMAGE_BYTES) {
                if !b.is_empty() && (b.len() as u64) <= MAX_IMAGE_BYTES {
                    return Some(b);
                }
            }
        } else if fallback.is_none() {
            fallback = Some(p);
        }
    }

    if let Some(p) = fallback {
        if let Some(b) = crate::limits::read_file(&p, MAX_IMAGE_BYTES) {
            if !b.is_empty() && (b.len() as u64) <= MAX_IMAGE_BYTES {
                return Some(b);
            }
        }
    }
    None
}

pub fn cover_check(path: &str) {
    let p = Path::new(path);
    println!("file    : {}", path);
    println!("exists  : {}", p.is_file());

    match lofty::read_from_path(p) {
        Ok(t) => {
            println!("type    : {:?}", t.file_type());
            println!("tags    : {}", t.tags().len());
            for tag in t.tags() {
                println!(
                    "  {:?} — {} items, {} pictures",
                    tag.tag_type(),
                    tag.len(),
                    tag.pictures().len()
                );
                for pic in tag.pictures() {
                    println!(
                        "      {:?} {:?} {} bytes",
                        pic.pic_type(),
                        pic.mime_type(),
                        pic.data().len()
                    );
                }
            }
        }
        Err(e) => println!("unreadable: {}", e),
    }

    match embedded_cover(p) {
        Some(b) => println!("embedded: {} bytes", b.len()),
        None => println!("embedded: none"),
    }
    match cover_bytes(path) {
        Some(b) => println!("RESULT  : cover found, {} bytes", b.len()),
        None => println!("RESULT  : no cover"),
    }
}

pub fn info_check(path: &str) {
    let p = Path::new(path);
    println!("file    : {}", path);
    println!("exists  : {}", p.is_file());

    match read_tagged(p).ok_or("unreadable") {
        Ok(t) => {
            let pr = t.properties();
            println!("--- lofty ---");
            println!("  duration    : {:?}", pr.duration());
            println!("  sample rate : {:?}", pr.sample_rate());
            println!("  bit depth   : {:?}", pr.bit_depth());
            println!("  audio bitrate: {:?}", pr.audio_bitrate());
            println!("  overall br  : {:?}", pr.overall_bitrate());
            println!("  channels    : {:?}", pr.channels());
        }
        Err(e) => println!("lofty could not read: {}", e),
    }

    let b = crate::decode::probe_info(path);
    println!("--- symphonia ---");
    println!("  duration  : {}", b.dur);
    println!("  sample rate: {}", b.sampling);
    println!("  bit depth : {}", b.depth);

    let d = read_track(p);
    println!("--- RESULT ---");
    println!("  kind    : {}", d.kind);
    println!("  fmt     : {}", d.fmt);
    println!("  rate    : {:?}", d.rate);
    println!("  bitrate : {}", d.bitrate);
    println!("  duration: {} ({})", d.dur, d.dur_text);
    println!("  title   : {}", d.title);
    println!("  artist  : {}", d.artist);
    println!("  album   : {}", d.album);
}

#[derive(Default)]
pub struct RawId3 {
    pub picture: Option<Vec<u8>>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
}

fn syncsafe32(b: &[u8]) -> usize {
    ((b[0] as usize & 0x7f) << 21)
        | ((b[1] as usize & 0x7f) << 14)
        | ((b[2] as usize & 0x7f) << 7)
        | (b[3] as usize & 0x7f)
}

fn u32be(b: &[u8]) -> usize {
    ((b[0] as usize) << 24) | ((b[1] as usize) << 16) | ((b[2] as usize) << 8) | (b[3] as usize)
}

fn unsync(b: &[u8]) -> Vec<u8> {
    let mut o = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        o.push(b[i]);
        if b[i] == 0xff && i + 1 < b.len() && b[i + 1] == 0x00 {
            i += 2;
            continue;
        }
        i += 1;
    }
    o
}

fn decode_text(enc: u8, b: &[u8]) -> String {
    match enc {
        0 => b.iter().map(|&c| c as char).collect(),
        3 => String::from_utf8_lossy(b).to_string(),
        1 | 2 => {
            let (body, buyuk) = if enc == 1 && b.len() >= 2 {
                if b[0] == 0xff && b[1] == 0xfe {
                    (&b[2..], false)
                } else if b[0] == 0xfe && b[1] == 0xff {
                    (&b[2..], true)
                } else {
                    (b, false)
                }
            } else {
                (b, enc == 2)
            };
            let mut u = Vec::with_capacity(body.len() / 2);
            let mut i = 0;
            while i + 1 < body.len() {
                u.push(if buyuk {
                    ((body[i] as u16) << 8) | body[i + 1] as u16
                } else {
                    ((body[i + 1] as u16) << 8) | body[i] as u16
                });
                i += 2;
            }
            String::from_utf16_lossy(&u)
        }
        _ => String::new(),
    }
}

fn terminator(b: &[u8], head: usize, enc: u8) -> Option<usize> {
    if enc == 1 || enc == 2 {
        let mut i = head;
        while i + 1 < b.len() {
            if b[i] == 0 && b[i + 1] == 0 {
                return Some(i + 2);
            }
            i += 2;
        }
        None
    } else {
        let mut i = head;
        while i < b.len() {
            if b[i] == 0 {
                return Some(i + 1);
            }
            i += 1;
        }
        None
    }
}

fn clean(s: String) -> Option<String> {
    let t = s.replace('\u{0}', "");
    let t = t.trim().to_string();
    if t.is_empty() {
        None
    } else {
        Some(t)
    }
}

pub fn raw_id3(path: &Path) -> Option<RawId3> {
    use std::io::Read;

    let mut f = std::fs::File::open(path).ok()?;
    let mut head = [0u8; 10];
    f.read_exact(&mut head).ok()?;
    if &head[0..3] != b"ID3" {
        return None;
    }

    let ver = head[3];
    if ver < 2 || ver > 4 {
        return None;
    }

    let flags = head[5];
    let size = syncsafe32(&head[6..10]);
    if size == 0 || size > MAX_IMAGE_BYTES as usize {
        return None;
    }

    let mut body = vec![0u8; size];
    f.read_exact(&mut body).ok()?;
    if flags & 0x80 != 0 {
        body = unsync(&body);
    }

    let mut i = 0usize;
    if flags & 0x40 != 0 && body.len() >= 4 {
        i += if ver == 4 {
            syncsafe32(&body[0..4])
        } else {
            u32be(&body[0..4]) + 4
        };
    }

    let id_size = if ver == 2 { 3 } else { 4 };
    let head_size = if ver == 2 { 6 } else { 10 };

    let mut out = RawId3::default();

    while i + head_size <= body.len() {
        if body[i] == 0 {
            break;
        }

        let id: Vec<u8> = body[i..i + id_size].to_vec();

        let frame_size = if ver == 2 {
            ((body[i + 3] as usize) << 16) | ((body[i + 4] as usize) << 8) | body[i + 5] as usize
        } else if ver == 4 {
            syncsafe32(&body[i + 4..i + 8])
        } else {
            u32be(&body[i + 4..i + 8])
        };

        let mut fstart = i + head_size;
        let fend = fstart + frame_size;
        if frame_size == 0 || fend > body.len() {
            break;
        }

        let mut skip = false;
        if ver >= 3 {
            let f1 = body[i + 8];
            let f2 = body[i + 9];
            if ver == 4 {
                if f2 & 0x0c != 0 {
                    skip = true;
                }
                if f2 & 0x01 != 0 {
                    fstart += 4;
                }
            } else if f1 & 0xc0 != 0 {
                skip = true;
            }
        }

        if !skip && fstart < fend {
            let g = &body[fstart..fend];
            let resim_mi = id == b"APIC" || id == b"PIC";

            if resim_mi {
                if out.picture.is_none() && g.len() > 4 {
                    let enc = g[0];
                    let mut k = 1usize;
                    if id == b"APIC" {
                        k = terminator(g, k, 0).unwrap_or(g.len());
                    } else {
                        k += 3;
                    }
                    if k < g.len() {
                        k += 1;
                        k = terminator(g, k, enc).unwrap_or(g.len());
                        if k < g.len() && g.len() - k <= MAX_IMAGE_BYTES as usize {
                            out.picture = Some(g[k..].to_vec());
                        }
                    }
                }
            } else if g.len() > 1 && [b"TIT2".as_slice(), b"TT2", b"TPE1", b"TP1", b"TALB", b"TAL"].contains(&id.as_slice()) {
                let end = g.len().min(MAX_TAG_BYTES * 2 + 2);
                let value = clean(decode_text(g[0], &g[1..end]));
                if (id == b"TIT2" || id == b"TT2") && out.title.is_none() {
                    out.title = value;
                } else if (id == b"TPE1" || id == b"TP1") && out.artist.is_none() {
                    out.artist = value;
                } else if (id == b"TALB" || id == b"TAL") && out.album.is_none() {
                    out.album = value;
                }
            }
        }

        i = fend;
    }

    Some(out)
}

pub fn replay_gain(path: &str) -> Option<(f64, Option<f64>)> {
    let p = Path::new(path);
    if kind_of(p).is_none() || !p.is_file() {
        return None;
    }
    let tagged = read_tagged(p)?;
    for tag in tagged.tags() {
        if let Some(gain) = tag.get_string(&ItemKey::ReplayGainTrackGain).and_then(rg_number) {
            let peak = tag
                .get_string(&ItemKey::ReplayGainTrackPeak)
                .and_then(rg_number)
                .filter(|v| *v > 0.0 && *v < 10.0);
            return Some((gain, peak));
        }
    }
    None
}

fn rg_number(text: &str) -> Option<f64> {
    let t = text.trim();
    let t = t.strip_suffix("dB").or_else(|| t.strip_suffix("db")).unwrap_or(t).trim();
    let v = t.trim_start_matches('+').parse::<f64>().ok()?;
    (v.is_finite() && v.abs() < 60.0).then_some(v)
}

fn read_tagged(p: &Path) -> Option<lofty::file::TaggedFile> {
    if kind_of(p).is_none() || !p.is_file() { return None; }
    if let Ok(pr) = Probe::open(p) {
        if let Ok(pr) = pr.guess_file_type() {
            if let Ok(t) = pr.read() {
                return Some(t);
            }
        }
    }
    lofty::read_from_path(p).ok()
}

fn embedded_cover(p: &Path) -> Option<Vec<u8>> {
    if let Some(t) = read_tagged(p) {
        if let Some(b) = tagged_cover(&t) {
            return Some(b);
        }
    }
    raw_id3(p).and_then(|h| h.picture).filter(|b| !b.is_empty() && b.len() as u64 <= MAX_IMAGE_BYTES)
}

fn tagged_cover(tagged: &lofty::file::TaggedFile) -> Option<Vec<u8>> {
    for tag in tagged.tags() {
        let mut pick = tag
            .pictures()
            .iter()
            .find(|x| x.pic_type() == PictureType::CoverFront);
        if pick.is_none() {
            pick = tag.pictures().first();
        }
        if let Some(pic) = pick {
            let d = pic.data();
            if !d.is_empty() && (d.len() as u64) <= MAX_IMAGE_BYTES {
                return Some(d.to_vec());
            }
        }
    }
    None
}

fn sibling_cover(dir: &Path, self_path: &Path) -> Option<Vec<u8>> {
    let mut count = 0;
    for entry in std::fs::read_dir(dir).ok()?.take(10_000).flatten() {
        let p = entry.path();
        if p == self_path || !p.is_file() || kind_of(&p).is_none() {
            continue;
        }
        count += 1;
        if count > 40 {
            break;
        }
        if let Some(b) = embedded_cover(&p) {
            return Some(b);
        }
    }
    None
}

static COVER_CACHE: OnceLock<Mutex<VecDeque<(String,Option<Vec<u8>>)>>> = OnceLock::new();

fn cover_cache_key(path: &str) -> String {
    let stamp = std::fs::metadata(path)
        .ok()
        .map(|m| {
            let t = m
                .modified()
                .ok()
                .and_then(|x| x.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|x| x.as_nanos())
                .unwrap_or(0);
            format!("{}:{}", m.len(), t)
        })
        .unwrap_or_default();
    format!("{}|{}", path, stamp)
}

fn cover_bytes_uncached(path: &str) -> Option<Vec<u8>> {
    let p = Path::new(path);

    if let Some(b) = embedded_cover(p) {
        return Some(b);
    }

    let dir = match p.parent() {
        Some(d) => d,
        None => {
            eprintln!("[cover] no folder: {}", path);
            return None;
        }
    };

    if let Some(b) = dir_cover(dir) {
        return Some(b);
    }

    if let Some(b) = sibling_cover(dir, p) {
        return Some(b);
    }

    if let Some(ust) = dir.parent() {
        if let Some(b) = dir_cover(ust) {
            return Some(b);
        }
    }

    eprintln!("[cover] not found: {}", path);
    None
}

pub fn cover_bytes(path: &str) -> Option<Vec<u8>> {
    if kind_of(Path::new(path)).is_none() || !Path::new(path).is_file() { return None; }
    let key = cover_cache_key(path);
    let cache = COVER_CACHE.get_or_init(|| Mutex::new(VecDeque::new()));
    if let Ok(mut g)=cache.lock(){if let Some(i)=g.iter().position(|(k,_)|k==&key){let entry=g.remove(i)?;let found=entry.1.clone();g.push_back(entry);return found;}}

    let found = cover_bytes_uncached(path);
    if let Ok(mut g) = cache.lock() {
        g.retain(|(k,_)|k!=&key);
        if found
            .as_ref()
            .map(|b| b.len() <= MAX_CACHED_COVER_BYTES)
            .unwrap_or(true)
        {
            let size=found.as_ref().map_or(0,Vec::len);
            while !g.is_empty()&&(g.len()>=32||g.iter().map(|(_,v)|v.as_ref().map_or(0,Vec::len)).sum::<usize>()+size>8*1024*1024){g.pop_front();}
            g.push_back((key,found.clone()));
        }
    }
    found
}

pub fn cover_data(path: String) -> Option<String> {
    cover_bytes(&path).map(|b| data_url(&b))
}

pub fn image_data(path: String) -> Option<String> {
    let len = std::fs::metadata(&path).ok()?.len();
    if len == 0 || len > MAX_IMAGE_BYTES {
        return None;
    }
    let bytes = crate::limits::read_file(Path::new(&path), MAX_IMAGE_BYTES)?;

    if bytes.is_empty() || (bytes.len() as u64) > MAX_IMAGE_BYTES {
        return None;
    }
    if sniff_mime(&bytes) == "application/octet-stream" { return None; }
    Some(data_url(&bytes))
}

fn tag_of(path: &Path) -> Option<Tag> {
    let tagged = match read_tagged(path) {
        Some(v) => v,
        None => {
            let ext = path
                .extension()
                .and_then(|v| v.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();

            if ext != "mp3" {
                eprintln!("[tags] metadata could not be read: {}", path.display());
                return None;
            }

            let mut tag = Tag::new(TagType::Id3v2);
            if let Some(old) = raw_id3(path) {
                if let Some(v) = old.title {
                    tag.set_title(v);
                }
                if let Some(v) = old.artist {
                    tag.set_artist(v);
                }
                if let Some(v) = old.album {
                    tag.set_album(v);
                }
                if let Some(bytes) = old.picture {
                    if !bytes.is_empty() && (bytes.len() as u64) <= MAX_IMAGE_BYTES {
                        let mime = MimeType::from_str(sniff_mime(&bytes));
                        tag.push_picture(Picture::new_unchecked(
                            PictureType::CoverFront,
                            Some(mime),
                            None,
                            bytes,
                        ));
                    }
                }
            }
            return Some(tag);
        }
    };
    if let Some(t) = tagged.primary_tag() {
        return Some(t.clone());
    }

    let mut tag = Tag::new(tagged.primary_tag_type());
    if let Some(old) = tagged.first_tag() {
        if let Some(v) = old.title() {
            tag.set_title(v.into_owned());
        }
        if let Some(v) = old.artist() {
            tag.set_artist(v.into_owned());
        }
        if let Some(v) = old.album() {
            tag.set_album(v.into_owned());
        }
        for picture in old.pictures() {
            tag.push_picture(picture.clone());
        }
    }
    Some(tag)
}

fn written_tags_match(path: &Path, title: &str, artist: &str, album: &str) -> bool {
    let tagged = match read_tagged(path) {
        Some(v) => v,
        None => return false,
    };
    let tag = match tagged.primary_tag().or_else(|| tagged.first_tag()) {
        Some(v) => v,
        None => return false,
    };

    let title_ok = title.is_empty()
        || tag.title().map(|v| v.trim() == title).unwrap_or(false);
    let artist_ok = artist.is_empty()
        || tag.artist().map(|v| v.trim() == artist).unwrap_or(false);
    let album_ok = album.is_empty()
        || tag.album().map(|v| v.trim() == album).unwrap_or(false);

    title_ok && artist_ok && album_ok
}

fn clear_cover_cache() {
    if let Some(cache) = COVER_CACHE.get() {
        if let Ok(mut entries) = cache.lock() {
            entries.clear();
        }
    }
}

fn save_tag_atomic(tag: &Tag, path: &Path, verify: impl FnOnce(&Path) -> bool) -> std::io::Result<()> {
    use std::fs::{self, File, OpenOptions};
    let target = path.canonicalize()?;
    let original = fs::metadata(&target)?;
    if !original.is_file() || original.permissions().readonly() {
        return Err(std::io::Error::other("media file is not writable"));
    }
    let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("media");
    let staged=crate::staging::EditStage::new(&target,ext)?;
    let tmp=staged.path.clone();
    let result = (|| {
        let mut copy = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        std::io::copy(&mut File::open(&target)?, &mut copy)?;
        drop(copy);
        tag.save_to_path(&tmp, WriteOptions::default()).map_err(|e| std::io::Error::other(e.to_string()))?;
        if !verify(&tmp) { return Err(std::io::Error::other("metadata verification failed")); }
        OpenOptions::new().write(true).open(&tmp)?.sync_all()?;
        fs::set_permissions(&tmp, original.permissions())?;
        let current = fs::metadata(&target)?;
        if current.len() != original.len() || current.modified()? != original.modified()? {
            return Err(std::io::Error::other("media file changed during editing"));
        }
        fs::rename(&tmp, &target)
    })();
    drop(staged);
    result
}

pub fn write_tags(path: String, title: String, artist: String, album: String) -> bool {
    let _write = match TAG_WRITE_LOCK.try_lock() { Ok(g) => g, Err(_) => return false };
    let p = Path::new(&path);
    if !p.is_file() {
        eprintln!("[tags] file does not exist: {:?}", path);
        return false;
    }
    if [&title, &artist, &album]
        .iter()
        .any(|v| v.len() > MAX_TAG_BYTES || v.contains('\0'))
    {
        eprintln!("[tags] invalid field value: {:?}", path);
        return false;
    }

    let mut tag = match tag_of(p) {
        Some(t) => t,
        None => {
            eprintln!("[tags] no writable tag type: {:?}", path);
            return false;
        }
    };

    if !title.is_empty() {
        tag.set_title(title.clone());
    }
    if !artist.is_empty() {
        tag.set_artist(artist.clone());
    }
    if !album.is_empty() {
        tag.set_album(album.clone());
    }

    match save_tag_atomic(&tag, p, |staged| written_tags_match(staged, &title, &artist, &album)) {
        Ok(_) if written_tags_match(p, &title, &artist, &album) => true,
        Ok(_) => {
            eprintln!("[tags] verification failed after writing: {}", path);
            false
        }
        Err(e) => {
            eprintln!("[tags] write failed {}: {}", path, e);
            false
        }
    }
}

pub fn write_cover(path: String, src: String) -> bool {
    let _write = match TAG_WRITE_LOCK.try_lock() { Ok(g) => g, Err(_) => return false };
    let p = Path::new(&path);
    if !p.is_file() {
        eprintln!("[cover] audio file does not exist: {:?}", path);
        return false;
    }

    let bytes = match crate::limits::read_file(Path::new(&src), MAX_IMAGE_BYTES) {
        Some(b) => b,
        None => return false,
    };
    if bytes.is_empty() || sniff_mime(&bytes) == "application/octet-stream" {
        eprintln!("[cover] invalid image size: {} bytes ({:?})", bytes.len(), src);
        return false;
    }

    let mut tag = match tag_of(p) {
        Some(t) => t,
        None => {
            eprintln!("[cover] no writable tag type: {:?}", path);
            return false;
        }
    };

    let mime = MimeType::from_str(sniff_mime(&bytes));

    let expected = bytes.clone();
    let pic = Picture::new_unchecked(PictureType::CoverFront, Some(mime), None, bytes);

    tag.remove_picture_type(PictureType::CoverFront);
    tag.push_picture(pic);

    match save_tag_atomic(&tag, p, |staged| embedded_cover(staged).as_deref() == Some(expected.as_slice())) {
        Ok(_) => {
            clear_cover_cache();
            if embedded_cover(p).as_deref() == Some(expected.as_slice()) {
                true
            } else {
                eprintln!("[cover] verification failed after writing: {}", path);
                false
            }
        }
        Err(e) => {
            eprintln!("[cover] write failed {}: {}", path, e);
            false
        }
    }
}

pub fn remove_cover(path: String) -> bool {
    let _write = match TAG_WRITE_LOCK.try_lock() { Ok(g) => g, Err(_) => return false };
    let p = Path::new(&path);
    if !p.is_file() {
        eprintln!("[cover] audio file does not exist: {:?}", path);
        return false;
    }

    let mut tag = match tag_of(p) {
        Some(t) => t,
        None => {
            eprintln!("[cover] no writable tag type: {:?}", path);
            return false;
        }
    };

    while !tag.pictures().is_empty() {
        tag.remove_picture(0);
    }

    match save_tag_atomic(&tag, p, |staged| embedded_cover(staged).is_none()) {
        Ok(_) => {
            clear_cover_cache();
            if embedded_cover(p).is_none() {
                true
            } else {
                eprintln!("[cover] verification failed after removing: {}", path);
                false
            }
        }
        Err(e) => {
            eprintln!("[cover] remove failed {}: {}", path, e);
            false
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Line {
    pub t: f64,
    pub s: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Lyrics {
    pub source: String,
    pub synced: bool,
    pub lines: Vec<Line>,
}

fn parse_time(s: &str) -> Option<f64> {
    let s = s.trim();
    let (m, rest) = s.split_once(':')?;
    let minutes: f64 = m.trim().parse().ok()?;

    let secs: f64 = rest.trim().replace(':', ".").parse().ok()?;
    if !minutes.is_finite() || !secs.is_finite() || minutes < 0.0 || secs < 0.0 || secs >= 60.0 {
        return None;
    }
    Some(minutes * 60.0 + secs)
}

fn parse_lrc(text: &str) -> (bool, Vec<Line>) {
    let mut out: Vec<Line> = Vec::new();
    let mut offset = 0.0f64;
    let mut synced = false;

    for raw in text.lines() {
        if out.len() >= MAX_LYRICS_LINES {
            break;
        }
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }

        let mut rest = line;
        let mut times: Vec<f64> = Vec::new();
        let mut had_tag = false;

        while rest.starts_with('[') {
            let end = match rest.find(']') {
                Some(i) => i,
                None => break,
            };
            had_tag = true;
            let inside = &rest[1..end];
            rest = rest[end + 1..].trim_start();

            if let Some(t) = parse_time(inside) {
                if times.len() < 64 {
                    times.push(t);
                }
            } else if let Some(v) = inside.strip_prefix("offset:") {
                offset = v.trim().parse::<f64>().ok().filter(|v| v.is_finite()).unwrap_or(0.0) / 1000.0;
            }
        }

        let body = rest.trim().to_string();

        if times.is_empty() {
            if !body.is_empty() && !had_tag {
                out.push(Line { t: -1.0, s: body });
            }
        } else {
            synced = true;
            for t in times
                .into_iter()
                .take(MAX_LYRICS_LINES.saturating_sub(out.len()))
            {
                out.push(Line { t, s: body.clone() });
            }
        }
    }

    if synced {
        out.retain(|l| l.t >= 0.0);
        for l in &mut out {
            l.t = (l.t - offset).max(0.0);
        }
        out.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap_or(std::cmp::Ordering::Equal));
    }
    (synced, out)
}

fn sidecar(path: &Path) -> Option<PathBuf> {
    let stem = path.file_stem()?.to_string_lossy().to_lowercase();
    let dir = path.parent()?;

    for entry in std::fs::read_dir(dir).ok()?.take(10_000).flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase());
        if ext.as_deref() != Some("lrc") {
            continue;
        }
        let s = p.file_stem().map(|s| s.to_string_lossy().to_lowercase());
        if s.as_deref() == Some(stem.as_str()) {
            return Some(p);
        }
    }
    None
}

fn decode_text_file(bytes: Vec<u8>) -> String {
    match String::from_utf8(bytes) {
        Ok(text) => match text.strip_prefix('\u{feff}') {
            Some(rest) => rest.to_string(),
            None => text,
        },
        Err(e) => encoding_rs::WINDOWS_1254.decode(e.as_bytes()).0.into_owned(),
    }
}

fn read_text_limited(path: &Path, max_bytes: u64) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > max_bytes {
        return None;
    }
    Some(decode_text_file(crate::limits::read_file(path, max_bytes)?))
}

pub fn read_lyrics(path: String) -> Option<Lyrics> {
    let p = Path::new(&path);

    if let Some(lrc) = sidecar(p) {
        if let Some(text) = read_text_limited(&lrc, MAX_LYRICS_BYTES) {
            let (synced, lines) = parse_lrc(&text);
            if !lines.is_empty() {
                return Some(Lyrics {
                    source: lrc
                        .file_name()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| "lrc".into()),
                    synced,
                    lines,
                });
            }
        }
    }

    if let Ok(tagged) = lofty::read_from_path(p) {
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(text) = tag.get_string(&lofty::tag::ItemKey::Lyrics) {
                if text.len() as u64 > MAX_LYRICS_BYTES {
                    return None;
                }
                let (synced, lines) = parse_lrc(text);
                if !lines.is_empty() {
                    return Some(Lyrics {
                        source: "embedded".into(),
                        synced,
                        lines,
                    });
                }
            }
        }
    }

    None
}

#[derive(Serialize, Clone, Debug)]
pub struct ChannelDto {
    pub name: String,
    pub group: String,
    pub logo: String,
    pub url: String,
}

fn attr(line: &str, key: &str) -> String {
    let pat = format!("{}=\"", key);
    if let Some(i) = line.find(&pat) {
        let rest = &line[i + pat.len()..];
        if let Some(j) = rest.find('"') {
            return rest[..j].to_string();
        }
    }
    String::new()
}

fn extinf_parts(line: &str) -> (&str, &str) {
    let mut quoted = false;
    for (i, c) in line.char_indices() {
        match c {
            '"' => quoted = !quoted,
            ',' if !quoted => return (&line[..i], line[i + 1..].trim()),
            _ => {}
        }
    }
    (line, "")
}

pub fn read_m3u(path: String) -> Vec<ChannelDto> {
    let text = match read_text_limited(Path::new(&path), MAX_PLAYLIST_BYTES) {
        Some(t) => t,
        None => return Vec::new(),
    };

    let mut out: Vec<ChannelDto> = Vec::new();
    let mut name = String::new();
    let mut group = String::new();
    let mut logo = String::new();

    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXTINF") {
            let (head, title) = extinf_parts(line);
            group = attr(head, "group-title");
            logo = attr(head, "tvg-logo");
            name = if title.is_empty() { attr(head, "tvg-name") } else { title.to_string() };
        } else if !line.starts_with('#') {
            if name.is_empty() {
                name = line.rsplit('/').next().unwrap_or("CHANNEL").to_string();
            }
            out.push(ChannelDto {
                name: std::mem::take(&mut name),
                group: std::mem::take(&mut group),
                logo: std::mem::take(&mut logo),
                url: line.to_string(),
            });
            if out.len() >= MAX_PLAYLIST_ENTRIES {
                break;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_offset_shifts_lyrics_earlier() {
        let (synced, lines) = parse_lrc("[00:10.00]late\n[offset:+1000]\n[00:20.00]later\n");
        assert!(synced);
        assert_eq!(lines.iter().map(|l| l.t).collect::<Vec<_>>(), vec![9.0, 19.0]);
        let (_, lines) = parse_lrc("[offset:-500]\n[00:01.00]a\n");
        assert_eq!(lines[0].t, 1.5);
    }

    #[test]
    fn text_files_accept_bom_and_turkish_code_page() {
        let (_, lines) = parse_lrc(&decode_text_file("\u{feff}[00:01.00]first\n".as_bytes().to_vec()));
        assert_eq!(lines[0].s, "first");
        let legacy = vec![0xDE, b'a', b'r', b'k', 0xFD, b' ', b'M', 0xFC, b'z', b'i', b'k'];
        assert_eq!(decode_text_file(legacy), "Şarkı Müzik");
        let utf16 = vec![0xFF, 0xFE, b'O', 0, b'K', 0];
        assert_eq!(decode_text_file(utf16), "OK");
    }

    #[cfg(unix)]
    #[test]
    fn scan_follows_symlinks_and_skips_hidden_entries() {
        let root = std::env::temp_dir().join(format!("khx-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (real, lib) = (root.join("real"), root.join("lib"));
        std::fs::create_dir_all(real.join("album")).unwrap();
        std::fs::create_dir_all(lib.join(".Trash-1000")).unwrap();
        for f in [real.join("song.wav"), real.join("album/deep.wav"), lib.join("own.wav"),
                  lib.join("._own.wav"), lib.join(".Trash-1000/deleted.wav")] {
            std::fs::write(f, b"not really audio").unwrap();
        }
        std::os::unix::fs::symlink(real.join("song.wav"), lib.join("linked.wav")).unwrap();
        std::os::unix::fs::symlink(real.join("album"), lib.join("album")).unwrap();
        std::os::unix::fs::symlink(&lib, lib.join("loop")).unwrap();
        std::os::unix::fs::symlink(lib.join("own.wav"), lib.join("own-again.wav")).unwrap();

        let found = scan_paths(vec![lib.display().to_string(), lib.join("._own.wav").display().to_string()]);
        let mut names: Vec<_> = found.tracks.iter()
            .map(|t| t.path.strip_prefix(&format!("{}/", lib.display())).unwrap().to_string())
            .collect();
        names.sort();
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(names, vec!["album/deep.wav", "linked.wav", "own.wav"]);
    }

    #[test]
    fn extinf_names_and_attributes_keep_their_commas() {
        let line = "#EXTINF:-1 group-title=\"News, Talk\" tvg-logo=\"http://x/l.png\",Radio, FM 98";
        let (head, title) = extinf_parts(line);
        assert_eq!(title, "Radio, FM 98");
        assert_eq!(attr(head, "group-title"), "News, Talk");
        assert_eq!(attr(head, "tvg-logo"), "http://x/l.png");
        assert_eq!(extinf_parts("#EXTINF:-1 tvg-name=\"A\"").1, "");
    }
}
