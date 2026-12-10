use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use tiny_http::{Header, Method, Response, Server, StatusCode};

static PORT: Mutex<Option<u16>> = Mutex::new(None);

static WEBROOT: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);
static ACTIVE_REQUESTS: AtomicUsize = AtomicUsize::new(0);
static ACTIVE_REMOTE: AtomicUsize = AtomicUsize::new(0);
static ACTIVE_COVERS: AtomicUsize = AtomicUsize::new(0);
static ACTIVE_DECODERS: AtomicUsize = AtomicUsize::new(0);
const MAX_REQUESTS: usize = 24;
const MAX_REMOTE: usize = 8;

struct ActiveGuard(&'static AtomicUsize);

impl Drop for ActiveGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Release);
    }
}

fn inert_headers() -> Vec<Header> {
    [
        ("X-Content-Type-Options", "nosniff"),
        ("Content-Security-Policy", "sandbox; default-src 'none'; frame-ancestors 'none'"),
        ("X-Frame-Options", "DENY"),
        ("Referrer-Policy", "no-referrer"),
        ("Cross-Origin-Resource-Policy", "same-origin"),
    ].iter().filter_map(|(k, v)| Header::from_bytes(k.as_bytes(), v.as_bytes()).ok()).collect()
}

pub fn set_webroot(p: std::path::PathBuf) {
    if let Ok(mut g) = WEBROOT.lock() {
        *g = Some(p);
    }
}

pub fn proxy_port() -> Option<u16> {
    PORT.lock().ok().and_then(|p| *p)
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hi = (bytes[i + 1] as char).to_digit(16);
                let lo = (bytes[i + 2] as char).to_digit(16);
                match (hi, lo) {
                    (Some(h), Some(l)) => {
                        out.push((h * 16 + l) as u8);
                        i += 3;
                    }
                    _ => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn param(path: &str, key: &str) -> Option<String> {
    let q = path.split('?').nth(1)?;
    for pair in q.split('&') {
        let mut it = pair.splitn(2, '=');
        if it.next() == Some(key) {
            return Some(percent_decode(it.next()?));
        }
    }
    None
}

fn target(path: &str) -> Option<String> {
    let q = path.split('?').nth(1)?;
    for pair in q.split('&') {
        let mut it = pair.splitn(2, '=');
        if it.next() == Some("u") {
            let raw = it.next()?;
            let url = percent_decode(raw);
            if url.starts_with("http://") || url.starts_with("https://") {
                return Some(url);
            }
        }
    }
    None
}

fn mime_for(path: &str) -> &'static str {
    let e = path.rsplit('.').next().unwrap_or("").to_lowercase();
    match e.as_str() {
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/opus",
        "aiff" | "aif" => "audio/aiff",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "m3u8" | "m3u" => "application/vnd.apple.mpegurl",
        "mpd" => "application/dash+xml",
        "ts" => "video/mp2t",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

fn cover_slot() -> bool {
    let started = std::time::Instant::now();
    loop {
        if ACTIVE_COVERS.fetch_add(1, Ordering::AcqRel) < 2 {
            return true;
        }
        ACTIVE_COVERS.fetch_sub(1, Ordering::Release);
        if started.elapsed() >= std::time::Duration::from_secs(8) {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
}

fn handle_cover(request: tiny_http::Request) {
    if !cover_slot() {
        let _ = request.respond(Response::empty(429));
        return;
    }
    let _cover = ActiveGuard(&ACTIVE_COVERS);
    let raw = request.url().to_string();

    let src = match param(&raw, "src") {
        Some(s) if !s.is_empty() => s,
        _ => {
            let _ = request.respond(Response::empty(400));
            return;
        }
    };

    let bytes = match crate::media::cover_bytes(&src) {
        Some(b) if !b.is_empty() => b,
        _ => {
            let _ = request.respond(Response::empty(404));
            return;
        }
    };

    let mut hs = inert_headers();
    if let Ok(h) = Header::from_bytes(
        &b"Content-Type"[..],
        crate::media::sniff_mime(&bytes).as_bytes(),
    ) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
        hs.push(h);
    }

    let len = bytes.len();
    let _ = request.respond(Response::new(
        StatusCode(200),
        hs,
        std::io::Cursor::new(bytes),
        Some(len),
        None,
    ));
}

fn handle_file(request: tiny_http::Request) {
    let raw = request.url().to_string();

    let src = match param(&raw, "src") {
        Some(s) if !s.is_empty() => s,
        _ => {
            let _ = request.respond(Response::empty(400));
            return;
        }
    };

    if crate::media::kind_of(Path::new(&src)).is_none() || !Path::new(&src).is_file() {
        let _ = request.respond(Response::empty(403));
        return;
    }

    let mut f = match File::open(&src) {
        Ok(f) => f,
        Err(_) => {
            let _ = request.respond(Response::empty(404));
            return;
        }
    };

    let total = match f.metadata() {
        Ok(m) => m.len(),
        Err(_) => {
            let _ = request.respond(Response::empty(500));
            return;
        }
    };

    let mut start: u64 = 0;
    let mut end: u64 = total.saturating_sub(1);
    let mut partial = false;

    for h in request.headers() {
        if h.field.equiv("Range") {
            let v = h.value.as_str();
            if let Some(r) = v.strip_prefix("bytes=") {
                let mut it = r.splitn(2, '-');
                let a = it.next().unwrap_or("").trim();
                let b = it.next().unwrap_or("").trim();
                if a.is_empty() && !b.is_empty() {
                    if let Ok(n) = b.parse::<u64>() {
                        if n > 0 {
                            start = total.saturating_sub(n);
                            end = total.saturating_sub(1);
                            partial = true;
                        }
                    }
                } else if !a.is_empty() {
                    if let Ok(n) = a.parse::<u64>() {
                        start = n;
                        partial = true;
                    }
                    if !b.is_empty() {
                        if let Ok(n) = b.parse::<u64>() {
                            end = n.min(total.saturating_sub(1));
                            partial = true;
                        }
                    }
                }
            }
            break;
        }
    }

    if total == 0 || start > end || start >= total {
        let mut hs = inert_headers();
        if let Ok(h) = Header::from_bytes(
            &b"Content-Range"[..],
            format!("bytes */{}", total).as_bytes(),
        ) {
            hs.push(h);
        }
        let _ = request.respond(Response::new(
            StatusCode(416),
            hs,
            std::io::empty(),
            Some(0),
            None,
        ));
        return;
    }

    if f.seek(SeekFrom::Start(start)).is_err() {
        let _ = request.respond(Response::empty(500));
        return;
    }

    let len = end - start + 1;
    let body = std::io::BufReader::with_capacity(256 * 1024, f.take(len));

    let mut hs = inert_headers();
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], mime_for(&src).as_bytes()) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]) {
        hs.push(h);
    }
    if partial {
        let cr = format!("bytes {}-{}/{}", start, end, total);
        if let Ok(h) = Header::from_bytes(&b"Content-Range"[..], cr.as_bytes()) {
            hs.push(h);
        }
    }

    let code = if partial { 206 } else { 200 };
    let _ = request.respond(Response::new(
        StatusCode(code),
        hs,
        body,
        Some(len as usize),
        None,
    ));
}

fn handle_dec(request: tiny_http::Request) {
    if ACTIVE_DECODERS.fetch_add(1, Ordering::AcqRel) >= 2 {
        ACTIVE_DECODERS.fetch_sub(1, Ordering::Release);
        let _ = request.respond(Response::empty(429));
        return;
    }
    let _decode = ActiveGuard(&ACTIVE_DECODERS);
    let raw = request.url().to_string();

    let src = match param(&raw, "src") {
        Some(s) if !s.is_empty() => s,
        _ => {
            let _ = request.respond(Response::empty(400));
            return;
        }
    };

    if crate::media::kind_of(Path::new(&src)).is_none() || !Path::new(&src).is_file() {
        let _ = request.respond(Response::empty(404));
        return;
    }

    let start = param(&raw, "t")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let toplam = param(&raw, "d")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);

    if !start.is_finite() || !toplam.is_finite() || start < 0.0 || toplam < 0.0 {
        let _ = request.respond(Response::empty(400));
        return;
    }
    let (stream, uzunluk) = match crate::decode::wav_stream(&src, start.max(0.0), toplam) {
        Some(x) => x,
        None => {
            let _ = request.respond(Response::empty(415));
            return;
        }
    };

    let mut hs = inert_headers();
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"audio/wav"[..]) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Accept-Ranges"[..], &b"none"[..]) {
        hs.push(h);
    }

    let _ = request.respond(Response::new(
        StatusCode(200),
        hs,
        stream,
        Some(uzunluk),
        None,
    ));
}

fn handle_static(request: tiny_http::Request) {
    let root = match WEBROOT
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .and_then(|p| p.canonicalize().ok())
    {
        Some(k) => k,
        None => {
            let _ = request.respond(Response::empty(404));
            return;
        }
    };

    let mut rel = request.url().split('?').next().unwrap_or("/").to_string();
    if rel == "/" || rel.is_empty() {
        rel = "/index.html".into();
    }

    let rel_path = Path::new(rel.trim_start_matches('/'));
    if rel_path
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        let _ = request.respond(Response::empty(403));
        return;
    }

    let full = match root.join(rel_path).canonicalize() {
        Ok(p) if p.starts_with(&root) && p.is_file() => p,
        _ => {
            let _ = request.respond(Response::empty(404));
            return;
        }
    };
    let data = match File::open(&full) {
        Ok(f) => f,
        Err(_) => { let _ = request.respond(Response::empty(404)); return; }
    };
    let uz = match data.metadata() {
        Ok(m) if m.is_file() => m.len() as usize,
        _ => { let _ = request.respond(Response::empty(404)); return; }
    };

    let ctype = match full.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    };

    let mut hs = Vec::new();
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], ctype.as_bytes()) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
        hs.push(h);
    }
    for (name, value) in [
        ("X-Content-Type-Options", "nosniff"),
        ("X-Frame-Options", "DENY"),
        ("Referrer-Policy", "no-referrer"),
        (
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; media-src 'self' data: blob: http: https:; connect-src 'self' http: https:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        ),
    ] {
        if let Ok(h) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
            hs.push(h);
        }
    }

    let _ = request.respond(Response::new(
        StatusCode(200),
        hs,
        data,
        Some(uz),
        None,
    ));
}

fn valid_host(request: &tiny_http::Request) -> bool {
    let port = match proxy_port() {
        Some(p) => p,
        None => return false,
    };
    let expected = format!("127.0.0.1:{}", port);
    request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Host"))
        .map(|h| h.value.as_str().trim() == expected)
        .unwrap_or(false)
}

fn handle(request: tiny_http::Request) {
    if !valid_host(&request) || !crate::security::authorized(&request, proxy_port().unwrap_or(0)) {
        let _ = request.respond(Response::empty(403));
        return;
    }

    let is_cmd = request.url().starts_with("/cmd/");
    if !is_cmd && request.method() != &Method::Get {
        let _ = request.respond(Response::empty(405));
        return;
    }

    let dynamic = is_cmd
        || request.url().starts_with("/cover?")
        || request.url().starts_with("/file?")
        || request.url().starts_with("/dec?")
        || request.url().starts_with("/px/")
        || request.url().starts_with("/?u=");

    let cross_site = request.headers().iter().any(|h| {
        h.field.equiv("Sec-Fetch-Site") &&
            h.value.as_str().eq_ignore_ascii_case("cross-site")
    });

    if dynamic && cross_site {
        let _ = request.respond(Response::empty(403));
        return;
    }

    if is_cmd {
        crate::api::handle_cmd(request);
        return;
    }
    if request.url().starts_with("/cover?") {
        handle_cover(request);
        return;
    }
    if request.url().starts_with("/file?") {
        handle_file(request);
        return;
    }
    if request.url().starts_with("/dec?") {
        handle_dec(request);
        return;
    }

    if request.url().starts_with("/px/") {
        match px_target(request.url()) {
            Some(u) => handle_remote(request, u),
            None => {
                let _ = request.respond(Response::empty(400));
            }
        }
        return;
    }

    if !request.url().starts_with("/?u=") {
        handle_static(request);
        return;
    }

    match target(request.url()) {
        Some(u) => handle_remote(request, u),
        None => {
            let _ = request.respond(Response::empty(400));
        }
    }
}

fn px_target(path: &str) -> Option<String> {
    let rest = match path.strip_prefix("/px/") {
        Some(r) => r,
        None => return None,
    };

    let mut it = rest.splitn(2, '/');
    let scheme = match it.next() {
        Some(s) => s,
        None => return None,
    };
    let rest = it.next().unwrap_or("");

    if rest.is_empty() {
        return None;
    }
    if scheme != "http" && scheme != "https" {
        return None;
    }

    Some(format!("{}://{}", scheme, rest))
}

fn handle_remote(request: tiny_http::Request, url: String) {
    if ACTIVE_REMOTE.fetch_add(1, Ordering::Acquire) >= MAX_REMOTE {
        ACTIVE_REMOTE.fetch_sub(1, Ordering::Release);
        let _ = request.respond(Response::empty(503));
        return;
    }
    let _remote = ActiveGuard(&ACTIVE_REMOTE);

    let range = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    let upstream = crate::remote::get(&url, range.as_deref(), false, std::time::Duration::from_secs(15));

    match upstream {
        Ok(resp) => {
            let status = resp.status().as_u16();
            if !(resp.status().is_success() || status == 416) {
                let _ = request.respond(Response::empty(status));
                return;
            }
            let ctype = match resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
            {
                Some(v) => v.to_string(),
                None => {
                    let rel = resp.url().path();
                    let t = mime_for(rel);
                    if t == "application/octet-stream" {
                        "audio/mpeg".to_string()
                    } else {
                        t.to_string()
                    }
                }
            };

            let media_type = ctype.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
            if !(media_type.starts_with("audio/") || media_type.starts_with("video/")
                || matches!(media_type.as_str(), "application/octet-stream" | "application/json"
                    | "application/vnd.apple.mpegurl" | "application/x-mpegurl"
                    | "application/dash+xml" | "application/ogg" | "text/plain" | "text/vtt")) {
                let _ = request.respond(Response::empty(415));
                return;
            }
            let mut headers = inert_headers();
            if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], ctype.as_bytes()) {
                headers.push(h);
            }
            if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
                headers.push(h);
            }

            for name in [
                reqwest::header::CONTENT_RANGE,
                reqwest::header::ACCEPT_RANGES,
            ] {
                if let Some(value) = resp.headers().get(&name).and_then(|v| v.to_str().ok()) {
                    if let Ok(h) = Header::from_bytes(name.as_str().as_bytes(), value.as_bytes()) {
                        headers.push(h);
                    }
                }
            }

            let len = resp.content_length().and_then(|n| usize::try_from(n).ok());
            let body = Response::new(StatusCode(status), headers, resp, len, None);
            let _ = request.respond(body);
        }
        Err(code) => {
            let _ = request.respond(Response::empty(code));
        }
    }
}

pub fn start() -> Option<u16> {
    let server = Server::http("127.0.0.1:0").ok()?;
    let port = server.server_addr().to_ip()?.port();
    if let Ok(mut g) = PORT.lock() {
        *g = Some(port);
    }

    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            if ACTIVE_REQUESTS.fetch_add(1, Ordering::Acquire) >= MAX_REQUESTS {
                ACTIVE_REQUESTS.fetch_sub(1, Ordering::Release);
                let _ = request.respond(Response::empty(503));
                continue;
            }
            std::thread::spawn(move || {
                let _active = ActiveGuard(&ACTIVE_REQUESTS);
                handle(request);
            });
        }
    });

    Some(port)
}

fn probe_blocking(url: &str) -> bool {
    let resp = crate::remote::get(url, Some("bytes=0-1"), false, std::time::Duration::from_secs(5));

    match resp {
        Ok(r) => {
            let code = r.status().as_u16();
            if !(r.status().is_success() || code == 206) {
                return false;
            }
            let ctype = r
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_lowercase();

            if ctype.is_empty() {
                return true;
            }
            ctype.starts_with("audio/")
                || ctype.starts_with("video/")
                || ctype.contains("mpegurl")
                || ctype.contains("ogg")
                || ctype.contains("octet-stream")
        }
        Err(_) => false,
    }
}

pub fn probe_stream(url: String) -> bool {
    probe_blocking(&url)
}

#[derive(serde::Serialize, Default)]
pub struct StreamInfo {
    pub ok: bool,
    pub codec: String,
    pub bitrate: u32,
    pub sampling: u32,
    pub channels: u32,
    pub server: String,
    pub name: String,
}

fn codec_from_type(ctype: &str) -> &'static str {
    let c = ctype.to_lowercase();
    if c.contains("mpegurl") || c.contains("vnd.apple") {
        "HLS"
    } else if c.contains("aac") {
        "AAC"
    } else if c.contains("flac") {
        "FLAC"
    } else if c.contains("opus") {
        "OPUS"
    } else if c.contains("ogg") || c.contains("vorbis") {
        "OGG"
    } else if c.contains("mp4") {
        "MP4"
    } else if c.contains("mpeg") || c.contains("mp3") {
        "MP3"
    } else {
        ""
    }
}

fn audio_info(raw: &str, key: &str) -> u32 {
    for part in raw.split(';') {
        let mut kv = part.splitn(2, '=');
        let k = kv.next().unwrap_or("").trim().to_lowercase();
        let v = kv.next().unwrap_or("").trim();
        if k.ends_with(key) {
            if let Ok(n) = v.parse::<u32>() {
                return n;
            }
        }
    }
    0
}

fn info_blocking(url: &str) -> StreamInfo {
    let mut out = StreamInfo::default();

    let resp = match crate::remote::get(url, None, true, std::time::Duration::from_secs(5)) {
        Ok(r) => r,
        Err(_) => return out,
    };

    let code = resp.status().as_u16();
    if !(resp.status().is_success() || code == 206) {
        return out;
    }

    let h = resp.headers();
    let get = |k: &str| -> String {
        h.get(k)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .trim()
            .to_string()
    };

    let ctype = get("content-type");
    out.codec = codec_from_type(&ctype).to_string();

    let ai = get("ice-audio-info");
    if !ai.is_empty() {
        out.sampling = audio_info(&ai, "samplerate");
        out.bitrate = audio_info(&ai, "bitrate");
        out.channels = audio_info(&ai, "channels");
    }

    if out.bitrate == 0 {
        if let Ok(n) = get("icy-br").parse::<u32>() {
            out.bitrate = n;
        }
    }
    if out.sampling == 0 {
        if let Ok(n) = get("icy-sr").parse::<u32>() {
            out.sampling = n;
        }
    }

    out.name = get("icy-name");
    out.server = {
        let s = get("server");
        if s.is_empty() {
            get("icy-notice2")
        } else {
            s
        }
    };

    out.ok = !out.codec.is_empty() || out.bitrate > 0 || out.sampling > 0;
    out
}

pub fn stream_info(url: String) -> StreamInfo {
    info_blocking(&url)
}
