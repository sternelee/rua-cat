//! Cat video catalogue and streaming.
//!
//! Videos are plain files in `backend/videos` (override with `SPCAT_VIDEO_DIR`).
//! `GET /api/videos` returns a shuffled manifest; `GET /videos/:file` serves a
//! file with HTTP Range support so the mini-program player can seek.

use std::path::{Path as FsPath, PathBuf};

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, Method, Response, StatusCode};
use rand::seq::SliceRandom;
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::state::AppState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoItem {
    id: String,
    title: String,
    /// Root-relative URL; the client prefixes its API base.
    url: String,
    poster: Option<String>,
}

#[derive(Serialize)]
struct VideosResponse {
    videos: Vec<VideoItem>,
    notice: &'static str,
}

const VIDEO_EXTENSIONS: [&str; 4] = ["mp4", "m4v", "webm", "mov"];
const POSTER_EXTENSIONS: [&str; 4] = ["webp", "jpg", "jpeg", "png"];

fn extension(path: &FsPath) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

/// Percent-encode a path segment, keeping URL-safe ASCII intact.
fn encode_segment(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn find_poster(path: &FsPath) -> Option<String> {
    for ext in POSTER_EXTENSIONS {
        let candidate = path.with_extension(ext);
        if candidate.is_file() {
            return Some(format!(
                "/videos/{}",
                encode_segment(&candidate.file_name()?.to_string_lossy())
            ));
        }
    }
    None
}

fn send(status: StatusCode, value: &impl Serialize) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(Body::from(serde_json::to_vec(value).unwrap_or_default()))
        .unwrap()
}

/// Shuffled catalogue. Unreadable/missing directories degrade to an empty list
/// instead of taking the whole page down.
pub async fn list(State(state): State<AppState>) -> Response<Body> {
    let mut items = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&state.config.video_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() || !VIDEO_EXTENSIONS.contains(&extension(&path).as_str()) {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let title = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(name)
                .replace(['_', '-'], " ");
            items.push(VideoItem {
                id: name.to_string(),
                title,
                url: format!("/videos/{}", encode_segment(name)),
                poster: find_poster(&path),
            });
        }
    }
    items.shuffle(&mut rand::thread_rng());
    send(
        StatusCode::OK,
        &VideosResponse {
            notice: "把 mp4/webm/mov 文件放进 backend/videos 即可出现在这里。",
            videos: items,
        },
    )
}

/// Parse a single-range `bytes=` header. Multi-range requests intentionally
/// fall back to a full 200 response.
fn parse_range(value: Option<&str>, total: u64) -> Option<Result<(u64, u64), ()>> {
    let value = value?.strip_prefix("bytes=")?.trim();
    if value.contains(',') {
        return None;
    }
    let (start, end) = value.split_once('-')?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        if suffix == 0 {
            return Some(Err(()));
        }
        let start = total.saturating_sub(suffix);
        return Some(Ok((start, total - 1)));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        total.saturating_sub(1)
    } else {
        end.parse::<u64>().ok()?.min(total.saturating_sub(1))
    };
    if start >= total || start > end {
        return Some(Err(()));
    }
    Some(Ok((start, end)))
}

fn video_mime(extension: &str) -> &'static str {
    match extension {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        _ => "application/octet-stream",
    }
}

fn empty_response(
    status: StatusCode,
    content_type: &str,
    len: u64,
    range: Option<(u64, u64, u64)>,
) -> Response<Body> {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, len)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "public, max-age=3600");
    if let Some((start, end, total)) = range {
        builder = builder.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total}"),
        );
    }
    builder.body(Body::empty()).unwrap()
}

/// Serve one video/poster file from the configured directory.
pub async fn serve(
    State(state): State<AppState>,
    method: Method,
    Path(file): Path<String>,
    headers: HeaderMap,
) -> Response<Body> {
    if file.is_empty() || file.contains(['/', '\\']) || file == "." || file == ".." {
        return empty_response(StatusCode::FORBIDDEN, "text/plain", 9, None);
    }

    let ext = extension(FsPath::new(&file));
    if !VIDEO_EXTENSIONS.contains(&ext.as_str()) && !POSTER_EXTENSIONS.contains(&ext.as_str()) {
        return empty_response(StatusCode::NOT_FOUND, "text/plain", 9, None);
    }

    let root = &state.config.video_dir;
    let path: PathBuf = root.join(&file);
    let Ok(metadata) = tokio::fs::metadata(&path).await else {
        return empty_response(StatusCode::NOT_FOUND, "text/plain", 9, None);
    };
    if !metadata.is_file() {
        return empty_response(StatusCode::NOT_FOUND, "text/plain", 9, None);
    }

    let total = metadata.len();
    let range = match parse_range(
        headers.get(header::RANGE).and_then(|v| v.to_str().ok()),
        total,
    ) {
        None => None,
        Some(Err(())) => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                .body(Body::empty())
                .unwrap();
        }
        Some(Ok((start, end))) => Some((start, end)),
    };

    let content_type = if VIDEO_EXTENSIONS.contains(&extension(&path).as_str()) {
        video_mime(&extension(&path))
    } else {
        match extension(&path).as_str() {
            "webp" => "image/webp",
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            _ => "application/octet-stream",
        }
    };

    if method == Method::HEAD {
        let len = range.map(|(s, e)| e - s + 1).unwrap_or(total);
        let status = if range.is_some() {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        };
        return empty_response(status, content_type, len, range.map(|(s, e)| (s, e, total)));
    }

    let mut file = match tokio::fs::File::open(&path).await {
        Ok(file) => file,
        Err(_) => return empty_response(StatusCode::NOT_FOUND, "text/plain", 9, None),
    };

    let (status, start, len) = match range {
        Some((start, end)) => (StatusCode::PARTIAL_CONTENT, start, end - start + 1),
        None => (StatusCode::OK, 0, total),
    };
    if let Err(error) = file.seek(std::io::SeekFrom::Start(start)).await {
        eprintln!("video seek failed: {error}");
        return empty_response(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", 21, None);
    }

    let mut bytes = Vec::with_capacity(len as usize);
    if let Err(error) = file.take(len).read_to_end(&mut bytes).await {
        eprintln!("video read failed: {error}");
        return empty_response(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", 21, None);
    }

    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, bytes.len())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "public, max-age=3600");
    if let Some((start, end)) = range {
        builder = builder.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total}"),
        );
    }
    builder.body(Body::from(bytes)).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_header_forms() {
        assert_eq!(parse_range(Some("bytes=0-"), 100), Some(Ok((0, 99))));
        assert_eq!(parse_range(Some("bytes=2-5"), 100), Some(Ok((2, 5))));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Some(Ok((90, 99))));
        assert_eq!(parse_range(Some("bytes=100-"), 100), Some(Err(())));
        assert_eq!(parse_range(Some("bytes=0-1,3-4"), 100), None);
    }

    #[test]
    fn segments_are_encoded() {
        assert_eq!(encode_segment("cat video.mp4"), "cat%20video.mp4");
        assert_eq!(encode_segment("猫.mp4"), "%E7%8C%AB.mp4");
        assert_eq!(encode_segment("safe-name_1.mp4"), "safe-name_1.mp4");
    }
}
