use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

static DNS_JOBS: AtomicUsize = AtomicUsize::new(0);

pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            !(o[0] == 0 || o[0] == 10 || o[0] == 127 || o[0] >= 224
                || (o[0] == 100 && (64..=127).contains(&o[1]))
                || (o[0] == 169 && o[1] == 254)
                || (o[0] == 172 && (16..=31).contains(&o[1]))
                || (o[0] == 192 && o[1] == 168)
                || (o[0] == 192 && o[1] == 0 && (o[2] == 0 || o[2] == 2))
                || (o[0] == 192 && o[1] == 88 && o[2] == 99)
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
                || (o[0] == 198 && o[1] == 51 && o[2] == 100)
                || (o[0] == 203 && o[1] == 0 && o[2] == 113))
        }
        IpAddr::V6(v) => {
            if let Some(v4) = v.to_ipv4() { return public_ip(IpAddr::V4(v4)); }
            let s = v.segments();
            (s[0] & 0xe000) == 0x2000
                && !(s[0] == 0x2001 && (s[1] < 0x0200 || s[1] == 0x0db8))
                && s[0] != 0x2002 && s[0] != 0x3fff
        }
    }
}

fn addresses(host: &str, port: u16) -> Result<Vec<SocketAddr>, u16> {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = host.parse::<IpAddr>() {
        return if public_ip(ip) { Ok(vec![SocketAddr::new(ip, port)]) } else { Err(403) };
    }
    if host.eq_ignore_ascii_case("localhost") || host.to_ascii_lowercase().ends_with(".localhost") {
        return Err(403);
    }
    if DNS_JOBS.fetch_add(1, Ordering::AcqRel) >= 4 {
        DNS_JOBS.fetch_sub(1, Ordering::Release);
        return Err(503);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let name = host.to_string();
    if std::thread::Builder::new().name("dns".into()).spawn(move || {
        let result = (name.as_str(), port).to_socket_addrs().map(|a| a.collect::<Vec<_>>());
        DNS_JOBS.fetch_sub(1, Ordering::Release);
        let _ = tx.send(result);
    }).is_err() {
        DNS_JOBS.fetch_sub(1, Ordering::Release);
        return Err(503);
    }
    let result = rx.recv_timeout(Duration::from_secs(3)).map_err(|_| 504u16)?
        .map_err(|_| 502u16)?;
    if result.is_empty() || result.len() > 64 || result.iter().any(|a| !public_ip(a.ip())) {
        return Err(403);
    }
    Ok(result)
}

pub fn get(raw: &str, range: Option<&str>, icy: bool, timeout: Duration)
    -> Result<reqwest::blocking::Response, u16>
{
    if raw.len() > 16 * 1024 { return Err(400); }
    let mut url = reqwest::Url::parse(raw).map_err(|_| 400u16)?;
    let began = Instant::now();
    for hop in 0..=5 {
        if began.elapsed() > timeout { return Err(504); }
        if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
            return Err(403);
        }
        let host = url.host_str().ok_or(400u16)?;
        let addrs = addresses(host, url.port_or_known_default().ok_or(400u16)?)?;
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .user_agent("KennedyHX900/1.0")
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addrs)
            .connect_timeout(Duration::from_secs(3))
            .timeout(timeout)
            .build().map_err(|_| 500u16)?;
        let mut req = client.get(url.clone()).header("Accept", "*/*")
            .header("Icy-MetaData", if icy { "1" } else { "0" });
        if let Some(value) = range { req = req.header(reqwest::header::RANGE, value); }
        let response = req.send().map_err(|e| if e.is_timeout() { 504u16 } else { 502u16 })?;
        if response.status().is_redirection() {
            if hop == 5 { return Err(502); }
            let next = response.headers().get(reqwest::header::LOCATION)
                .and_then(|h| h.to_str().ok()).ok_or(502u16)?;
            url = url.join(next).map_err(|_| 502u16)?;
        } else { return Ok(response); }
    }
    Err(502)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blocks_special_networks() {
        for ip in ["127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.169.254",
            "172.16.0.1", "192.168.1.1", "198.18.0.1", "::1", "::ffff:127.0.0.1",
            "fc00::1", "fe80::1", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1"] {
            assert!(!public_ip(ip.parse().unwrap()), "{}", ip);
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"] {
            assert!(public_ip(ip.parse().unwrap()), "{}", ip);
        }
    }
    #[test]
    fn rejects_credentials_and_local_requests() {
        for url in ["file:///etc/passwd", "http://127.0.0.1/", "http://[::1]/",
            "http://user:pass@example.com/", "http://169.254.169.254/"] {
            assert!(get(url, None, false, Duration::from_secs(1)).is_err());
        }
    }
}
