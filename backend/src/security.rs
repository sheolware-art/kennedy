use std::sync::OnceLock;
use tiny_http::Request;

static TOKEN: OnceLock<String> = OnceLock::new();

pub fn init() -> bool {
    let value = std::env::var("KENNEDY_SESSION_TOKEN").unwrap_or_default();
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return false;
    }
    TOKEN.set(value).is_ok()
}

fn token_matches(expected: &str, actual: &str) -> bool {
    if expected.len() != actual.len() { return false; }
    expected.bytes().zip(actual.bytes()).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

pub fn authorized(request: &Request, port: u16) -> bool {
    let expected = match TOKEN.get() { Some(t) => t, None => return false };
    let tokens: Vec<_> = request.headers().iter()
        .filter(|h| h.field.equiv("X-Kennedy-Token")).collect();
    if tokens.len() != 1 || !token_matches(expected, tokens[0].value.as_str()) { return false; }
    let origin = format!("http://127.0.0.1:{}", port);
    request.headers().iter().all(|h| {
        (!h.field.equiv("Origin") || h.value.as_str() == origin) &&
        (!h.field.equiv("Sec-Fetch-Site") ||
            matches!(h.value.as_str(), "same-origin" | "none"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_entire_token() {
        assert!(token_matches("abcd", "abcd"));
        assert!(!token_matches("abcd", "abce"));
        assert!(!token_matches("abcd", "abc"));
    }
}
