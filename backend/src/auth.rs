//! Passwords and cookie helpers. Sessions live in the store; this module only
//! knows how to hash secrets and read the `spc_sid` cookie.

use std::collections::HashMap;

use rand::RngCore;
use scrypt::{scrypt, Params};

/// Node's `crypto.scryptSync` defaults: N = 2^14 = 16384, r = 8, p = 1, 64-byte key.
const SCRYPT_LOG_N: u8 = 14;
const SCRYPT_R: u32 = 8;
const SCRYPT_P: u32 = 1;
const KEY_LEN: usize = 64;

/// Hash a password with scrypt. Returns `(salt_hex, hash_hex)`.
///
/// The salt is a 16-byte random value hex-encoded, and — matching the Node
/// reference — the **hex string itself** (not the decoded bytes) is fed to
/// scrypt as the salt.
pub fn hash_password(password: &str, salt: Option<&str>) -> (String, String) {
    let salt = salt.map(str::to_string).unwrap_or_else(|| {
        let mut bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut bytes);
        hex::encode(bytes)
    });
    let params =
        Params::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, KEY_LEN).expect("valid scrypt params");
    let mut out = [0u8; KEY_LEN];
    scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut out).expect("scrypt output length");
    (salt, hex::encode(out))
}

/// Verify a password against `(salt, expected_hash)`.
pub fn verify_password(password: &str, salt: &str, expected: &str) -> bool {
    let (_, hash) = hash_password(password, Some(salt));
    let Ok(a) = hex::decode(hash) else {
        return false;
    };
    let Ok(b) = hex::decode(expected) else {
        return false;
    };
    if a.len() != b.len() || a.is_empty() {
        return false;
    }
    constant_time_eq(&a, &b)
}

/// Constant-time byte comparison.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Parse a `Cookie` header into a map.
pub fn parse_cookies(header: Option<&str>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Some(raw) = header else {
        return out;
    };
    for part in raw.split(';') {
        let Some(eq) = part.find('=') else {
            continue;
        };
        let key = part[..eq].trim();
        if key.is_empty() {
            continue;
        }
        let value = part[eq + 1..].trim();
        out.insert(key.to_string(), percent_decode(value));
    }
    out
}

/// Minimal percent-decoding for cookie values (session ids are hex, so this
/// only matters for exotic proxies).
fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(&value[i + 1..i + 3], 16) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Generate a 32-byte random session id, hex-encoded.
pub fn new_session_id() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Generate a 16-byte random nonce, hex-encoded.
pub fn new_nonce() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Build the `Set-Cookie` value for the session cookie.
pub fn session_cookie(sid: &str, ttl_ms: i64, secure: bool) -> String {
    let secure = if secure { "; Secure" } else { "" };
    format!(
        "spc_sid={sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{}",
        ttl_ms / 1000,
        secure
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_round_trip() {
        let (salt, hash) = hash_password("hunter2hunter2", None);
        assert_eq!(salt.len(), 32);
        assert_eq!(hash.len(), 128);
        assert!(verify_password("hunter2hunter2", &salt, &hash));
        assert!(!verify_password("hunter2hunter3", &salt, &hash));
    }

    #[test]
    fn password_matches_a_known_node_vector() {
        // Produced by the Node reference:
        //   crypto.scryptSync('pw', '00112233445566778899aabbccddeeff', 64).toString('hex')
        let (salt, hash) = hash_password("pw", Some("00112233445566778899aabbccddeeff"));
        assert_eq!(salt, "00112233445566778899aabbccddeeff");
        // scryptSync('pw', '00112233445566778899aabbccddeeff', 64) on Node 26
        assert_eq!(
            hash,
            "6e2835ba17df191d6b0f74ad98ebcba22ce0a56935b9778e0f0bcc0a6d75577b27a750645595005a69aac8cbe13657f895934187ccfb0ca54d57c49036d0d8ef"
        );
    }

    #[test]
    fn cookies_are_parsed() {
        let jar = parse_cookies(Some("a=1; spc_sid=abc; b=z%20z"));
        assert_eq!(jar.get("spc_sid").map(String::as_str), Some("abc"));
        assert_eq!(jar.get("b").map(String::as_str), Some("z z"));
        assert!(parse_cookies(None).is_empty());
    }

    #[test]
    fn cookie_attributes_are_set() {
        let value = session_cookie("abc", 30 * 24 * 3600 * 1000, false);
        assert!(value.starts_with("spc_sid=abc;"));
        assert!(value.contains("HttpOnly"));
        assert!(value.contains("Max-Age=2592000"));
        assert!(!value.contains("Secure"));
        assert!(session_cookie("abc", 1000, true).contains("; Secure"));
    }
}
