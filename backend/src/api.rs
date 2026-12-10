use serde_json::{json, Value};
use std::io::Read;
use tiny_http::{Header, Method, Response, StatusCode};

const MAX_BODY: u64 = 8 * 1024 * 1024;
static SCAN: std::sync::Mutex<()> = std::sync::Mutex::new(());
static PEAKS: std::sync::Mutex<()> = std::sync::Mutex::new(());
static NETWORK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static METADATA: std::sync::Mutex<()> = std::sync::Mutex::new(());
static LEVEL: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn metin(request: &mut tiny_http::Request) -> Result<Value, u16> {
    let mut body = Vec::new();
    if request.body_length().is_some_and(|n|n as u64>MAX_BODY){return Err(413);}
    let started=std::time::Instant::now();let mut reader=request.as_reader().take(MAX_BODY+1);let mut chunk=[0;8192];
    loop{if started.elapsed()>=std::time::Duration::from_secs(5){return Err(408);}
     let n=reader.read(&mut chunk).map_err(|_|400u16)?;if n==0{break;}body.extend_from_slice(&chunk[..n]);}
    if body.len() as u64 > MAX_BODY {
        return Err(413u16);
    }
    if body.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&body).map_err(|_| 400u16)
}

fn wait_turn(
    gate: &'static std::sync::Mutex<()>,
    limit: std::time::Duration,
) -> Option<std::sync::MutexGuard<'static, ()>> {
    let started = std::time::Instant::now();
    loop {
        match gate.try_lock() {
            Ok(g) => return Some(g),
            Err(std::sync::TryLockError::Poisoned(p)) => return Some(p.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) => {}
        }
        if started.elapsed() >= limit {
            return None;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}

fn s(a: &Value, k: &str) -> String {
    a.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

fn n(a: &Value, k: &str) -> f64 {
    a.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

fn calistir(ad: &str, a: Value) -> Option<Value> {
    let v = match ad {
        "scan_paths" => {
            let paths: Vec<String> = a
                .get("paths")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            json!(crate::media::scan_paths(paths))
        }
        "read_lyrics" => json!(crate::media::read_lyrics(s(&a, "path"))),
        "read_m3u" => {
            let channels = crate::media::read_m3u(s(&a, "path"));
            let truncated = channels.len() >= 10_000;
            json!({ "channels": channels, "truncated": truncated })
        }
        "cover_data" => json!(crate::media::cover_data(s(&a, "path"))),
        "image_data" => json!(crate::media::image_data(s(&a, "path"))),

        "write_tags" => json!(crate::media::write_tags(
            s(&a, "path"),
            s(&a, "title"),
            s(&a, "artist"),
            s(&a, "album")
        )),
        "write_cover" => json!(crate::media::write_cover(s(&a, "path"), s(&a, "src"))),
        "remove_cover" => json!(crate::media::remove_cover(s(&a, "path"))),

        "dec_probe" => json!(crate::decode::dec_probe(s(&a, "path"))),
        "wave_peaks" => {
            let kova = a.get("buckets").and_then(|v| v.as_u64()).unwrap_or(800) as usize;
            json!(crate::decode::wave_peaks(s(&a, "path"), kova, n(&a, "dur")))
        }
        "track_level" => {
            let path = s(&a, "path");
            if let Some((gain, peak)) = crate::media::replay_gain(&path) {
                json!({ "src": "tag", "gain": gain, "peak": peak })
            } else if let Some((lufs, peak)) = crate::decode::loudness(&path) {
                json!({ "src": "measured", "lufs": lufs, "peak": peak })
            } else {
                Value::Null
            }
        }

        "proxy_port" => json!(crate::stream::proxy_port()),
        "probe_stream" => json!(crate::stream::probe_stream(s(&a, "url"))),
        "stream_info" => json!(crate::stream::stream_info(s(&a, "url"))),

        "load_state" => json!(crate::store::load_state().ok()),
        "save_state" => {
            let st = a.get("state").cloned().unwrap_or(Value::Null);
            json!(crate::store::save_state(st).is_ok())
        }
        "state_recovery" => json!(crate::store::state_recovery()),
        "load_radio_config" => json!(crate::store::load_radio_config().ok()),
        "save_radio_config" => {
            let c = a.get("config").cloned().unwrap_or(Value::Null);
            json!(crate::store::save_radio_config(c).is_ok())
        }
        "load_radio_cache" => json!(crate::store::load_radio_cache().ok()),
        "save_radio_cache" => {
            let c = a.get("cache").cloned().unwrap_or(Value::Null);
            json!(crate::store::save_radio_cache(c).is_ok())
        }

        _ => return None,
    };
    Some(v)
}

pub fn handle_cmd(mut request: tiny_http::Request) {
    if request.method() != &Method::Post {
        let _ = request.respond(Response::empty(405));
        return;
    }

    let json_content = request.headers().iter().any(|h| {
        h.field.equiv("Content-Type") &&
            h.value
                .as_str()
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("application/json")
    });

    if !json_content {
        let _ = request.respond(Response::empty(415));
        return;
    }

    let p = request.url().to_string();
    let ad = p
        .trim_start_matches("/cmd/")
        .split('?')
        .next()
        .unwrap_or("")
        .to_string();

    if ad.is_empty() {
        let _ = request.respond(Response::empty(400));
        return;
    }

    let args = match metin(&mut request) {
        Ok(v) => v,
        Err(kod) => {
            let _ = request.respond(Response::empty(kod));
            return;
        }
    };
    let args = if args.is_null() { json!({}) } else { args };
    if !args.is_object() {
        let _ = request.respond(Response::empty(400));
        return;
    }
    let (gate, wait) = match ad.as_str() {
        "scan_paths" => (Some(&SCAN), 90),
        "wave_peaks" => (Some(&PEAKS), 60),
        "track_level" => (Some(&LEVEL), 90),
        "probe_stream" | "stream_info" => (Some(&NETWORK), 20),
        "cover_data" | "image_data" | "read_lyrics" | "read_m3u" | "dec_probe" => (Some(&METADATA), 20),
        _ => (None, 0),
    };
    let _guard = if let Some(gate) = gate {
        match wait_turn(gate, std::time::Duration::from_secs(wait)) {
            Some(g) => Some(g),
            None => { let _ = request.respond(Response::empty(429)); return; }
        }
    } else { None };

    let out = if ad == "load_state" {
        match crate::store::load_state() {
            Ok(v) => Some(v),
            Err(_) => { let _ = request.respond(Response::empty(500)); return; }
        }
    } else { calistir(&ad, args) };

    let (kod, govde) = match out {
        Some(v) => (200u16, v.to_string()),
        None => (
            404u16,
            json!({ "error": "unknown command", "cmd": ad }).to_string(),
        ),
    };

    let mut hs = Vec::new();
    if let Ok(h) = Header::from_bytes(
        &b"Content-Type"[..],
        &b"application/json; charset=utf-8"[..],
    ) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
        hs.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"X-Content-Type-Options"[..], &b"nosniff"[..]) {
        hs.push(h);
    }
    let bayt = govde.into_bytes();
    let uz = bayt.len();
    let _ = request.respond(Response::new(
        StatusCode(kod),
        hs,
        std::io::Cursor::new(bayt),
        Some(uz),
        None,
    ));
}
