//! Cat video manifest, poster discovery, and HTTP Range streaming.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use ruacat::{build_router, config::Config, model::Db, state::AppState};
use serde_json::Value;
use tower::ServiceExt;

fn app_with_videos(files: &[(&str, &[u8])]) -> (Router, &'static tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));
    let video_dir = dir.path().join("videos");
    std::fs::create_dir_all(&video_dir).unwrap();
    for (name, bytes) in files {
        std::fs::write(video_dir.join(name), bytes).unwrap();
    }

    let mut config = Config::from_env_with(vec![("SPCAT_DATA_DIR", dir.path().to_str().unwrap())]);
    config.public_dir = dir.path().to_path_buf();
    config.video_dir = video_dir;
    (build_router(AppState::new(Db::default(), config)), dir)
}

async fn request(
    app: &Router,
    method: &str,
    uri: &str,
    range: Option<&str>,
) -> (StatusCode, Vec<u8>, axum::http::HeaderMap) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(range) = range {
        builder = builder.header("range", range);
    }
    let response = app
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (status, bytes, headers)
}

#[tokio::test]
async fn manifest_is_shuffled_and_includes_optional_posters() {
    let (app, _dir) = app_with_videos(&[
        ("a b.mp4", b"video-a"),
        ("second.webm", b"video-b"),
        ("ignored.txt", b"not a video"),
        ("a b.webp", b"poster"),
    ]);

    let (status, body, headers) = request(&app, "GET", "/api/videos", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["access-control-allow-origin"], "*");
    let json: Value = serde_json::from_slice(&body).unwrap();
    let videos = json["videos"].as_array().unwrap();
    assert_eq!(videos.len(), 2, "non-video files are excluded");

    let first = videos.iter().find(|v| v["id"] == "a b.mp4").unwrap();
    assert_eq!(first["url"], "/videos/a%20b.mp4");
    assert_eq!(first["poster"], "/videos/a%20b.webp");
    assert_eq!(first["title"], "a b");

    let second = videos.iter().find(|v| v["id"] == "second.webm").unwrap();
    assert_eq!(second["title"], "second");
    assert!(second["poster"].is_null());
}

#[tokio::test]
async fn video_supports_range_and_head() {
    let bytes = b"0123456789abcdef";
    let (app, _dir) = app_with_videos(&[("cat.mp4", bytes)]);

    let (status, body, headers) = request(&app, "GET", "/videos/cat.mp4", Some("bytes=2-5")).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(body, b"2345");
    assert_eq!(headers["content-range"], "bytes 2-5/16");
    assert_eq!(headers["content-length"], "4");
    assert_eq!(headers["content-type"], "video/mp4");
    assert_eq!(headers["accept-ranges"], "bytes");

    let (status, body, headers) = request(&app, "GET", "/videos/cat.mp4", Some("bytes=-4")).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(body, b"cdef");
    assert_eq!(headers["content-range"], "bytes 12-15/16");

    let (status, body, _) = request(&app, "GET", "/videos/cat.mp4", Some("bytes=99-")).await;
    assert_eq!(status, StatusCode::RANGE_NOT_SATISFIABLE);
    assert!(body.is_empty());

    let (status, body, headers) = request(&app, "HEAD", "/videos/cat.mp4", Some("bytes=0-3")).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert!(body.is_empty());
    assert_eq!(headers["content-length"], "4");
}

#[tokio::test]
async fn only_video_and_poster_files_are_served() {
    let (app, _dir) = app_with_videos(&[("cat.mp4", b"video"), ("README.md", b"private notes")]);

    let (status, _, _) = request(&app, "GET", "/videos/README.md", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _, _) = request(&app, "GET", "/videos/missing.mp4", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _, _) = request(&app, "GET", "/videos/..%2Fsecret.txt", None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
