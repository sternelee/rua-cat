//! Integration test: the same contract the Node `smoke-test.js` exercises.
//!
//! Boots the router in-process (no socket), drives it through a cookie-aware
//! client, and asserts on status codes and JSON shapes.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use ruacat::{build_router, config::Config, model::Db, state::AppState};
use serde_json::{json, Value};
use tower::ServiceExt;

const PASSWORD: &str = "pass1234";

struct Client {
    app: Router,
    cookie: Option<String>,
}

impl Client {
    fn new(app: Router) -> Self {
        Self { app, cookie: None }
    }

    async fn call(&mut self, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(cookie) = &self.cookie {
            builder = builder.header("cookie", cookie);
        }
        let request = match body {
            Some(value) => builder
                .header("content-type", "application/json")
                .body(Body::from(value.to_string()))
                .unwrap(),
            None => builder.body(Body::empty()).unwrap(),
        };

        let response = self.app.clone().oneshot(request).await.unwrap();

        if let Some(set_cookie) = response.headers().get("set-cookie") {
            let raw = set_cookie.to_str().unwrap();
            self.cookie = Some(raw.split(';').next().unwrap().to_string());
        }

        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, value)
    }

    async fn get(&mut self, uri: &str) -> (StatusCode, Value) {
        self.call("GET", uri, None).await
    }

    async fn post(&mut self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.call("POST", uri, Some(body)).await
    }
}

/// Build an app with a throwaway public dir and data dir.
fn app() -> Router {
    let dir = tempfile::tempdir().unwrap();
    let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));
    let root = dir.path();

    std::fs::write(root.join("index.html"), "<h1>Sweet Potato Cat</h1>").unwrap();
    std::fs::create_dir_all(root.join("js/cat")).unwrap();
    std::fs::create_dir_all(root.join("css")).unwrap();
    std::fs::create_dir_all(root.join("cat")).unwrap();
    std::fs::write(root.join("js/main.js"), "export {}").unwrap();
    std::fs::write(root.join("js/cat/engine.js"), "export {}").unwrap();
    std::fs::write(root.join("css/app.css"), "body{}").unwrap();
    std::fs::write(root.join("cat/cat.bin"), [0u8; 8]).unwrap();

    let mut config = Config::from_env_with(Vec::<(String, String)>::new());
    config.public_dir = root.to_path_buf();
    config.data_dir = root.join("data");
    config.db_file = config.data_dir.join("db.json");

    build_router(AppState::new(Db::default(), config))
}

fn num(value: &Value, path: &[&str]) -> Option<i64> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(key)?;
    }
    cursor.as_i64()
}

fn str(value: &Value, path: &[&str]) -> Option<String> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(key)?;
    }
    cursor.as_str().map(str::to_string)
}

fn bool(value: &Value, path: &[&str]) -> Option<bool> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(key)?;
    }
    cursor.as_bool()
}

#[tokio::test]
async fn static_assets_are_served() {
    let mut client = Client::new(app());

    let (status, body) = client.get("/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(str(&body, &[]).is_none()); // HTML is not JSON
    let (_, _) = (status, body);

    for path in [
        "/js/main.js",
        "/js/cat/engine.js",
        "/css/app.css",
        "/cat/cat.bin",
    ] {
        let (status, _) = client.get(path).await;
        assert_eq!(status, StatusCode::OK, "GET {path}");
    }
}

#[tokio::test]
async fn guest_flow() {
    let mut guest = Client::new(app());

    let (status, body) = guest.get("/api/me").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bool(&body, &["me", "guest"]), Some(true));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(6));
    assert_eq!(num(&body, &["rules", "freePerDay"]), Some(6));
    assert!(num(&body, &["now"]).unwrap() > 0);

    let (status, body) = guest.post("/api/feed", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(str(&body, &["kind"]).as_deref(), Some("free"));
    assert_eq!(num(&body, &["feeds"]), Some(1));
    assert_eq!(body.pointer("/me/nextFreeAt"), Some(&Value::Null));

    let (_, body) = guest.post("/api/feed", json!({})).await;
    assert_eq!(num(&body, &["feeds"]), Some(2));

    let (status, body) = guest.get("/api/stats?since=0").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body.pointer("/leaderboard")
            .and_then(Value::as_array)
            .map(Vec::len),
        Some(0),
        "guest must not appear on the leaderboard"
    );
    assert_eq!(num(&body, &["totalFeeds"]), Some(2));
    let events = body.pointer("/events").and_then(Value::as_array).unwrap();
    assert!(
        events
            .iter()
            .any(|e| e.get("type").and_then(Value::as_str) == Some("feed")
                && e.get("mine").and_then(Value::as_bool) == Some(true)),
        "own feed event should be flagged mine"
    );

    let seq = num(&body, &["seq"]).unwrap();

    // --- registration claims guest progress ---------------------------------
    let (status, body) = guest
        .post(
            "/api/auth/register",
            json!({
                "username": "smoke_user",
                "email": "smoke@example.com",
                "password": PASSWORD,
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(str(&body, &["name"]).as_deref(), Some("smoke_user"));

    let (_, body) = guest.get("/api/me").await;
    assert_eq!(bool(&body, &["me", "guest"]), Some(false));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(4));

    let (_, body) = guest.get(&format!("/api/stats?since={seq}")).await;
    let board = body
        .pointer("/leaderboard")
        .and_then(Value::as_array)
        .unwrap();
    assert_eq!(
        board[0].get("name").and_then(Value::as_str),
        Some("smoke_user")
    );
    assert_eq!(board[0].get("me").and_then(Value::as_bool), Some(true));
    assert_eq!(num(&body, &["me", "rank"]), Some(1));
    assert!(body
        .pointer("/events")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .any(|e| e.get("type").and_then(Value::as_str) == Some("join")));
}

#[tokio::test]
async fn validation_rejects_bad_input() {
    let mut anon = Client::new(app());

    let (status, _) = anon
        .post(
            "/api/auth/register",
            json!({ "username": "smoke_user", "email": "a@b.co", "password": PASSWORD }),
        )
        .await;
    // First use of the name succeeds on a fresh database.
    assert_eq!(status, StatusCode::OK);

    let (status, _) = anon
        .post(
            "/api/auth/register",
            json!({ "username": "smoke_user", "email": "a@b.co", "password": PASSWORD }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (status, _) = anon
        .post(
            "/api/auth/register",
            json!({ "username": "ab", "email": "a@b.co", "password": PASSWORD }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = anon
        .post(
            "/api/auth/register",
            json!({ "username": "validname", "email": "bad", "password": PASSWORD }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = anon
        .post(
            "/api/auth/register",
            json!({ "username": "validname", "email": "a@b.co", "password": "123" }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = anon
        .post(
            "/api/auth/login",
            json!({ "username": "smoke_user", "password": "wrong-pass" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn wallet_checkin_and_buy_are_gated() {
    let mut anon = Client::new(app());

    let (status, _) = anon.get("/api/wallet").await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "guest cannot link a wallet"
    );

    // Register, then ask for a nonce.
    let (status, _) = anon
        .post(
            "/api/auth/register",
            json!({
                "username": "wallet_user",
                "email": "w@example.com",
                "password": PASSWORD,
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = anon.get("/api/wallet").await;
    assert_eq!(status, StatusCode::OK);
    let message = str(&body, &["message"]).unwrap();
    assert!(message.contains("wallet_user"), "nonce message: {message}");

    let (status, _) = anon
        .post(
            "/api/wallet",
            json!({ "address": "x".repeat(32), "signature": vec![0; 64] }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "bad signature rejected");

    let (status, _) = anon.post("/api/checkin", json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "checkin needs a wallet");

    let (status, _) = anon.post("/api/buy/quote", json!({ "count": 5 })).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "buy gated while token not ready"
    );

    let (status, _) = anon
        .post("/api/buy/confirm", json!({ "signature": "x" }))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn logout_returns_to_a_fresh_guest() {
    let mut client = Client::new(app());

    let (status, _) = client
        .post(
            "/api/auth/register",
            json!({
                "username": "logout_user",
                "email": "l@example.com",
                "password": PASSWORD,
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (_, body) = client.get("/api/me").await;
    assert_eq!(bool(&body, &["me", "guest"]), Some(false));

    let (status, body) = client.post("/api/auth/logout", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bool(&body, &["ok"]), Some(true));

    let (_, body) = client.get("/api/me").await;
    assert_eq!(bool(&body, &["me", "guest"]), Some(true));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(6));
}

#[tokio::test]
async fn visit_is_counted_once_per_session() {
    let mut client = Client::new(app());

    let (status, body) = client.post("/api/visit", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bool(&body, &["ok"]), Some(true));

    let (_, body) = client.get("/api/stats").await;
    let first = num(&body, &["totalVisits"]).unwrap();
    assert_eq!(first, 1);

    // Same session -> not counted again.
    client.post("/api/visit", json!({})).await;
    let (_, body) = client.get("/api/stats").await;
    assert_eq!(num(&body, &["totalVisits"]), Some(1));
}

#[tokio::test]
async fn cooldown_is_applied_when_configured() {
    let dir = tempfile::tempdir().unwrap();
    let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));

    let mut config = Config::from_env_with(vec![
        ("SPCAT_FREE_EVERY_MS", "60000"),
        ("SPCAT_DATA_DIR", dir.path().to_str().unwrap()),
    ]);
    config.public_dir = dir.path().to_path_buf();

    let mut client = Client::new(build_router(AppState::new(Db::default(), config)));

    client.get("/api/me").await;
    let (_, body) = client.post("/api/feed", json!({})).await;
    assert_eq!(str(&body, &["kind"]).as_deref(), Some("free"));
    let next = num(&body, &["me", "nextFreeAt"]).unwrap();
    assert!(next > 0, "cooldown should be scheduled");

    // Second feed must fall back to stock (none) -> 429.
    let (status, _) = client.post("/api/feed", json!({})).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn unknown_api_route_is_404_json() {
    let mut client = Client::new(app());
    let (status, body) = client.get("/api/nope").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(str(&body, &["error"]).as_deref(), Some("Not found."));
}
