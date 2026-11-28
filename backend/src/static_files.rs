//! Static file serving for the mirrored frontend.
//!
//! Mirrors `server/static.js`: same MIME table, same cache headers
//! (code is always revalidated, media cached for an hour), same 404 page.

use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::http::{header, Method, Response, StatusCode, Uri};

use crate::state::AppState;

const NOT_FOUND_PAGE: &str = "<!DOCTYPE html><html><body style=\"font-family:sans-serif;text-align:center;padding:4em\"><h1>404</h1><p><a href=\"/\">🍠 Back to the cat</a></p></body></html>";

/// Resolve `..` and `.` segments without touching the filesystem.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Percent-decode a URI path, leaving malformed escapes untouched.
fn decode_path(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(&raw[i + 1..i + 3], 16) {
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

fn mime_for(extension: &str) -> &'static str {
    match extension {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "bin" => "application/octet-stream",
        "json" => "application/json; charset=utf-8",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

fn text_response(status: StatusCode, content_type: &str, body: String) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(body))
        .unwrap()
}

/// Serve a file from the public directory.
pub async fn serve(state: &AppState, method: &Method, uri: &Uri) -> Response<Body> {
    if method != Method::GET && method != Method::HEAD {
        return text_response(
            StatusCode::METHOD_NOT_ALLOWED,
            "application/json; charset=utf-8",
            "{\"error\":\"Method not allowed.\"}".to_string(),
        );
    }

    let decoded = decode_path(uri.path());
    let rel = if decoded == "/" {
        "/index.html"
    } else {
        decoded.as_str()
    };
    let root = &state.config.public_dir;
    let file = normalize(&root.join(rel.trim_start_matches('/')));

    // Refuse anything that escaped the public directory.
    if !file.starts_with(root) {
        return text_response(StatusCode::FORBIDDEN, "text/plain", "Forbidden".to_string());
    }

    let Ok(bytes) = tokio::fs::read(&file).await else {
        return text_response(
            StatusCode::NOT_FOUND,
            "text/html; charset=utf-8",
            NOT_FOUND_PAGE.to_string(),
        );
    };
    // A directory read succeeds but is not a file we can serve.
    if tokio::fs::metadata(&file)
        .await
        .map(|m| !m.is_file())
        .unwrap_or(true)
    {
        return text_response(
            StatusCode::NOT_FOUND,
            "text/html; charset=utf-8",
            NOT_FOUND_PAGE.to_string(),
        );
    }

    let extension = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let is_code = matches!(extension.as_str(), "html" | "htm" | "js" | "mjs" | "css");
    let cache = if is_code {
        "no-cache"
    } else {
        "public, max-age=3600"
    };

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_for(&extension))
        // H5 会把这些图片画进 canvas，必须允许跨域读取。
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, cache)
        .header(header::CONTENT_LENGTH, bytes.len());

    let body = if *method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(bytes)
    };
    builder = builder.header(header::ACCEPT_RANGES, "bytes");
    builder.body(body).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_collapses_dot_segments() {
        let p = Path::new("/a/b/../c/./d.html");
        assert_eq!(normalize(p), PathBuf::from("/a/c/d.html"));
    }

    #[test]
    fn normalize_cannot_escape_above_root() {
        let p = Path::new("/../../etc/passwd");
        assert_eq!(normalize(p), PathBuf::from("/etc/passwd"));
    }

    #[test]
    fn decode_handles_utf8_and_leaves_bad_escapes() {
        assert_eq!(decode_path("/js/main.js"), "/js/main.js");
        assert_eq!(decode_path("/%E4%B8%AD.js"), "/中.js");
        assert_eq!(decode_path("/%zz"), "/%zz");
    }

    #[test]
    fn mime_table_matches_the_reference() {
        assert_eq!(mime_for("html"), "text/html; charset=utf-8");
        assert_eq!(mime_for("bin"), "application/octet-stream");
        assert_eq!(mime_for("webp"), "image/webp");
        assert_eq!(mime_for("unknown"), "application/octet-stream");
    }
}
