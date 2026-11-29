//! End-to-end tests for WeChat login, the profile API (nickname + avatar),
//! and the three-game record API.
//! The code2Session exchange is replaced by a fake; no external network is used.

use std::sync::Arc;

use axum::body::Body;
use axum::http::{HeaderMap, Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use ruacat::{
    build_router,
    config::Config,
    model::{Db, WeappUser},
    state::{AppState, Code2Session, WechatLoginError},
};
use serde_json::{json, Value};
use tower::ServiceExt;

fn fake_wechat() -> Code2Session {
    Arc::new(|_appid, _secret, code| {
        let code = code.to_string();
        Box::pin(async move {
            match code.as_str() {
                "alice" => Ok(json!({ "openid": "openid-alice" })),
                "bob" => Ok(json!({ "openid": "openid-bob", "unionid": "union-bob" })),
                "bad-code" => Err(WechatLoginError::InvalidCode("invalid code".into())),
                "upstream" => Err(WechatLoginError::Upstream("timeout".into())),
                "malformed" => Ok(json!({ "session_key": "must-not-leak" })),
                _ => Err(WechatLoginError::InvalidCode("unknown test code".into())),
            }
        })
    })
}

fn app_with_rate(rate: usize) -> (Router, AppState) {
    let dir = tempfile::tempdir().unwrap();
    let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));
    let mut config = Config::from_env_with(vec![
        ("SPCAT_WEAPP_APPID", "wx-test"),
        ("SPCAT_WEAPP_SECRET", "secret-not-logged"),
        ("SPCAT_GAME_RATE_PER_MIN", &rate.to_string()),
        ("SPCAT_DATA_DIR", dir.path().to_str().unwrap()),
    ]);
    config.public_dir = dir.path().to_path_buf();
    // `avatar_dir` defaults to the *env-configured* public dir, which tests
    // override afterwards, so point it at the temp public dir explicitly.
    config.avatar_dir = dir.path().join("avatars");
    let state = AppState::with_code2session(Db::default(), config, fake_wechat());
    (build_router(state.clone()), state)
}

fn app() -> (Router, AppState) {
    app_with_rate(100)
}

struct Client {
    app: Router,
    token: Option<String>,
}

impl Client {
    fn new(app: Router) -> Self {
        Self { app, token: None }
    }

    async fn call(&mut self, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let (status, _, json) = match body {
            Some(value) => {
                self.request(
                    method,
                    uri,
                    Some("application/json"),
                    value.to_string().into_bytes(),
                    &[],
                )
                .await
            }
            None => self.request(method, uri, None, Vec::new(), &[]).await,
        };
        (status, json)
    }

    async fn login(&mut self, code: &str) -> (StatusCode, Value) {
        let (status, body) = self
            .call("POST", "/api/weapp/login", Some(json!({ "code": code })))
            .await;
        if status == StatusCode::OK {
            self.token = body
                .get("token")
                .and_then(Value::as_str)
                .map(str::to_string);
        }
        (status, body)
    }

    async fn score(&mut self, game: &str, score: i64, submission: &str) -> (StatusCode, Value) {
        self.call(
            "POST",
            &format!("/api/games/{game}/scores"),
            Some(json!({
                "score": score,
                "durationMs": 1234,
                "clientTs": 123,
                "submissionId": submission,
            })),
        )
        .await
    }

    /// Send a request and return `(status, headers, JSON body)`. The body is
    /// `Null` when the response isn't JSON (e.g. a static file).
    async fn request(
        &mut self,
        method: &str,
        uri: &str,
        content_type: Option<&str>,
        body: Vec<u8>,
        extra_headers: &[(&str, &str)],
    ) -> (StatusCode, HeaderMap, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(token) = &self.token {
            builder = builder.header("authorization", format!("Bearer {token}"));
        }
        if let Some(content_type) = content_type {
            builder = builder.header("content-type", content_type);
        }
        for (name, value) in extra_headers {
            builder = builder.header(*name, *value);
        }
        let request = builder.body(Body::from(body)).unwrap();
        let response = self.app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, headers, json)
    }

    async fn set_nickname(&mut self, nickname: &str) -> (StatusCode, Value) {
        self.call(
            "POST",
            "/api/weapp/profile",
            Some(json!({ "nickname": nickname })),
        )
        .await
    }

    /// Upload `data` as the `avatar` part, the way `Taro.uploadFile` does.
    async fn upload(
        &mut self,
        content_type: &str,
        file_name: &str,
        data: &[u8],
    ) -> (StatusCode, Value) {
        const BOUNDARY: &str = "ruacat-test-boundary";
        let body = multipart(BOUNDARY, "avatar", file_name, content_type, data);
        let content_type = format!("multipart/form-data; boundary={BOUNDARY}");
        self.upload_raw(&content_type, body).await
    }

    /// Send a raw body to `/api/weapp/avatar` with the given content type.
    async fn upload_raw(&mut self, content_type: &str, body: Vec<u8>) -> (StatusCode, Value) {
        let (status, _, json) = self
            .request("POST", "/api/weapp/avatar", Some(content_type), body, &[])
            .await;
        (status, json)
    }
}

#[tokio::test]
async fn login_reuses_user_and_logout_revokes_token() {
    let (app, state) = app();
    let mut alice = Client::new(app);

    let (status, body) = alice.login("alice").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body.get("isNew").and_then(Value::as_bool), Some(true));
    assert!(body.get("token").and_then(Value::as_str).is_some());
    let first_user = body
        .pointer("/user/id")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();

    // Only the token hash is persisted, never the token itself.
    let token = alice.token.clone().unwrap();
    let db = state.db.lock().await;
    assert_eq!(db.users.len(), 1);
    assert!(!db.tokens.contains_key(&token));
    assert_eq!(db.tokens.len(), 1);
    drop(db);

    let (status, body) = alice.login("alice").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body.get("isNew").and_then(Value::as_bool), Some(false));
    assert_eq!(
        body.pointer("/user/id").and_then(Value::as_str),
        Some(first_user.as_str())
    );

    let (status, body) = alice.call("GET", "/api/weapp/me", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body.pointer("/user/id").and_then(Value::as_str),
        Some(first_user.as_str())
    );

    let (status, _) = alice
        .call("POST", "/api/weapp/logout", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = alice.call("GET", "/api/weapp/me", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn expired_tokens_are_rejected() {
    let dir = tempfile::tempdir().unwrap();
    let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));
    let mut config = Config::from_env_with(vec![
        ("SPCAT_WEAPP_APPID", "wx-test"),
        ("SPCAT_WEAPP_SECRET", "secret"),
        ("SPCAT_WEAPP_TOKEN_TTL_MS", "-1"),
        ("SPCAT_DATA_DIR", dir.path().to_str().unwrap()),
    ]);
    config.public_dir = dir.path().to_path_buf();
    let state = AppState::with_code2session(Db::default(), config, fake_wechat());
    let mut client = Client::new(build_router(state));
    let (status, _) = client.login("alice").await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = client.call("GET", "/api/weapp/me", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn login_error_mapping_is_explicit() {
    let (app, _) = app();
    let mut client = Client::new(app);

    let (status, _) = client
        .call("POST", "/api/weapp/login", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = client.login("bad-code").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _) = client.login("upstream").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);

    let (status, _) = client.login("malformed").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
}

#[tokio::test]
async fn three_game_score_flow_updates_bests_and_leaderboards() {
    let (app, _) = app();
    let mut alice = Client::new(app.clone());
    let mut bob = Client::new(app.clone());
    alice.login("alice").await;
    bob.login("bob").await;

    let (status, body) = alice.score("cat", 100, "alice-sub-001").await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(body.get("rank").and_then(Value::as_i64), Some(1));
    assert_eq!(body.get("isNewBest").and_then(Value::as_bool), Some(true));

    let (status, _) = bob.score("cat", 200, "bob-sub-00001").await;
    assert_eq!(status, StatusCode::CREATED);

    let (_, body) = alice.score("cat", 150, "alice-sub-002").await;
    assert_eq!(
        body.pointer("/best/score").and_then(Value::as_i64),
        Some(150)
    );
    assert_eq!(body.get("rank").and_then(Value::as_i64), Some(2));

    // A lower score must not overwrite the best.
    let (_, body) = alice.score("cat", 50, "alice-sub-003").await;
    assert_eq!(
        body.pointer("/best/score").and_then(Value::as_i64),
        Some(150)
    );
    assert_eq!(body.get("isNewBest").and_then(Value::as_bool), Some(false));

    // Brush still accepts scores; spcat is server-accumulated only.
    let (status, body) = alice.score("spcat", 300, "alice-spcat-01").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body
        .get("error")
        .and_then(Value::as_str)
        .unwrap()
        .contains("不能手动提交"));
    let (status, _) = alice.score("brush", 400, "alice-brush-01").await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, body) = alice
        .call("GET", "/api/games/spcat/leaderboard", None)
        .await;
    assert!(body
        .get("top")
        .and_then(Value::as_array)
        .unwrap()
        .is_empty());
    assert_eq!(body.get("me"), Some(&Value::Null));

    let (_, body) = alice.call("GET", "/api/games/cat/leaderboard", None).await;
    let top = body.get("top").and_then(Value::as_array).unwrap();
    assert_eq!(top.len(), 2);
    assert_eq!(top[0].get("score").and_then(Value::as_i64), Some(200));
    assert_eq!(top[1].get("score").and_then(Value::as_i64), Some(150));
    assert_eq!(top[1].get("me").and_then(Value::as_bool), Some(true));
    assert_eq!(
        body.pointer("/me/best/score").and_then(Value::as_i64),
        Some(150)
    );
    assert!(body
        .get("notice")
        .and_then(Value::as_str)
        .unwrap()
        .contains("客户端上报"));

    let (_, body) = alice
        .call("GET", "/api/games/cat/records/me?limit=2", None)
        .await;
    let records = body.get("records").and_then(Value::as_array).unwrap();
    assert_eq!(records.len(), 2);
    assert_eq!(
        records[0].get("submissionId").and_then(Value::as_str),
        Some("alice-sub-003")
    );

    // Public leaderboard without a token has no `me` block.
    let mut anonymous = Client::new(app.clone());
    let (_, body) = anonymous
        .call("GET", "/api/games/cat/leaderboard", None)
        .await;
    assert_eq!(body.get("me"), Some(&Value::Null));
}

#[tokio::test]
async fn submission_is_idempotent() {
    let (app, _) = app();
    let mut alice = Client::new(app);
    alice.login("alice").await;

    let (_, first) = alice.score("brush", 77, "repeat-sub-001").await;
    let first_id = first
        .get("recordId")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();

    let (status, replay) = alice.score("brush", 77, "repeat-sub-001").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        replay.get("deduplicated").and_then(Value::as_bool),
        Some(true)
    );
    assert_eq!(
        replay.get("recordId").and_then(Value::as_str),
        Some(first_id.as_str())
    );

    let (_, body) = alice.call("GET", "/api/games/brush/records/me", None).await;
    assert_eq!(
        body.get("records").and_then(Value::as_array).map(Vec::len),
        Some(1)
    );
}

#[tokio::test]
async fn auth_and_validation_errors_are_rejected() {
    let (app, _) = app();
    let mut anonymous = Client::new(app.clone());
    let (status, _) = anonymous.score("cat", 1, "anon-sub-0001").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let mut alice = Client::new(app);
    alice.login("alice").await;
    let (status, _) = alice.score("unknown", 1, "unknown-sub-1").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = alice.score("cat", -1, "negative-sub1").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = alice.score("cat", 10_000_001, "too-large-sub1").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, _) = alice
        .call(
            "POST",
            "/api/games/cat/scores",
            Some(json!({ "score": 1.5, "submissionId": "float-sub-01" })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = alice
        .call("POST", "/api/games/cat/scores", Some(json!({ "score": 1 })))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn rate_limit_returns_retry_after() {
    let (app, _) = app_with_rate(2);
    let mut alice = Client::new(app);
    alice.login("alice").await;

    assert_eq!(
        alice.score("cat", 1, "rate-sub-0001").await.0,
        StatusCode::CREATED
    );
    assert_eq!(
        alice.score("cat", 2, "rate-sub-0002").await.0,
        StatusCode::CREATED
    );
    assert_eq!(
        alice.score("cat", 3, "rate-sub-0003").await.0,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn games_metadata_lists_all_three() {
    let (app, _) = app();
    let mut client = Client::new(app);
    let (status, body) = client.call("GET", "/api/games", None).await;
    assert_eq!(status, StatusCode::OK);
    let games = body.get("games").and_then(Value::as_array).unwrap();
    let ids: Vec<&str> = games
        .iter()
        .filter_map(|g| g.get("id").and_then(Value::as_str))
        .collect();
    assert_eq!(ids, vec!["cat", "spcat", "brush"]);
}

#[tokio::test]
async fn records_are_bounded_but_best_is_kept() {
    let (app, _) = app();
    let mut alice = Client::new(app);
    alice.login("alice").await;

    for i in 0..25 {
        let submission = format!("retention-{i:03}");
        let (status, _) = alice.score("brush", i, &submission).await;
        assert_eq!(status, StatusCode::CREATED);
    }

    let (_, body) = alice
        .call("GET", "/api/games/brush/records/me?limit=100", None)
        .await;
    let records = body.get("records").and_then(Value::as_array).unwrap();
    assert_eq!(records.len(), 20, "only the latest 20 submissions are kept");
    assert_eq!(records[0].get("score").and_then(Value::as_i64), Some(24));

    let (_, body) = alice
        .call("GET", "/api/games/brush/leaderboard", None)
        .await;
    assert_eq!(
        body.pointer("/me/best/score").and_then(Value::as_i64),
        Some(24)
    );
}

// --- profile: nickname --------------------------------------------------------

async fn spcat_player_name(state: &AppState, user_id: &str) -> String {
    let db = state.db.lock().await;
    let player_id = db.users[user_id].spcat_player_id.clone().unwrap();
    db.players[&player_id].name.clone()
}

#[tokio::test]
async fn update_profile_sets_nickname_and_syncs_the_spcat_player() {
    let (app, state) = app();
    let mut alice = Client::new(app);
    let (status, body) = alice.login("alice").await;
    assert_eq!(status, StatusCode::OK);
    // Fresh users have no avatar yet, but the field is always present.
    assert_eq!(
        body.pointer("/user/avatarUrl").and_then(Value::as_str),
        Some("")
    );
    let user_id = body
        .pointer("/user/id")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();

    // Opening 红薯猫 binds a Player whose display name follows the nickname.
    let (status, _) = alice.call("GET", "/api/weapp/spcat/me", None).await;
    assert_eq!(status, StatusCode::OK);
    let before = spcat_player_name(&state, &user_id).await;
    assert!(before.starts_with("玩家-"), "{before}");

    // Surrounding whitespace is trimmed.
    let (status, body) = alice.set_nickname("  小明\t").await;
    assert_eq!(status, StatusCode::OK);
    let user = body.get("user").unwrap();
    assert_eq!(user.get("nickname").and_then(Value::as_str), Some("小明"));
    assert_eq!(
        user.get("id").and_then(Value::as_str),
        Some(user_id.as_str())
    );
    assert_eq!(user.get("avatarUrl").and_then(Value::as_str), Some(""));
    assert!(user.get("createdAt").and_then(Value::as_i64).is_some());
    assert!(user.get("lastLoginAt").and_then(Value::as_i64).is_some());
    assert_eq!(
        body.as_object().unwrap().len(),
        1,
        "only the user is returned"
    );

    // Persisted, visible from /me and mirrored onto the bound Player.
    let (_, body) = alice.call("GET", "/api/weapp/me", None).await;
    assert_eq!(
        body.pointer("/user/nickname").and_then(Value::as_str),
        Some("小明")
    );
    assert_eq!(spcat_player_name(&state, &user_id).await, "小明");
    let (_, body) = alice.call("GET", "/api/weapp/spcat/me", None).await;
    assert_eq!(
        body.pointer("/me/name").and_then(Value::as_str),
        Some("小明")
    );
    {
        let db = state.db.lock().await;
        let player_id = db.users[&user_id].spcat_player_id.clone().unwrap();
        // The unique login key is not the display name and must not change.
        assert_eq!(
            db.players[&player_id].name_lower,
            format!("weapp_{user_id}")
        );
    }

    // 24 characters is the upper bound.
    let max = "猫".repeat(24);
    let (status, body) = alice.set_nickname(&max).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body.pointer("/user/nickname").and_then(Value::as_str),
        Some(max.as_str())
    );
}

#[tokio::test]
async fn update_profile_rejects_invalid_nicknames() {
    let (app, state) = app();
    let mut alice = Client::new(app);
    alice.login("alice").await;
    let before = {
        let db = state.db.lock().await;
        db.users.values().next().unwrap().nickname.clone()
    };

    // Empty after trimming, or longer than 24 characters.
    for bad in ["", "   ", "\t\n", "猫".repeat(25).as_str()] {
        let (status, body) = alice.set_nickname(bad).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad:?}");
        assert_chinese_error(&body);
    }
    // Missing, null, non-string, or malformed JSON.
    for body in [
        json!({}),
        json!({ "nickname": null }),
        json!({ "nickname": 123 }),
    ] {
        let (status, _) = alice.call("POST", "/api/weapp/profile", Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, _, body) = alice
        .request(
            "POST",
            "/api/weapp/profile",
            Some("application/json"),
            b"{not json".to_vec(),
            &[],
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_chinese_error(&body);

    // None of the rejected calls changed anything.
    let db = state.db.lock().await;
    assert_eq!(db.users.values().next().unwrap().nickname, before);
}

#[tokio::test]
async fn update_profile_is_rate_limited_per_user() {
    let (app, _) = app();
    let mut alice = Client::new(app.clone());
    alice.login("alice").await;
    for i in 0..5 {
        let (status, _) = alice.set_nickname(&format!("昵称{i}")).await;
        assert_eq!(status, StatusCode::OK, "edit {i} should be allowed");
    }

    let (status, headers, body) = alice
        .request(
            "POST",
            "/api/weapp/profile",
            Some("application/json"),
            json!({ "nickname": "第六次" }).to_string().into_bytes(),
            &[],
        )
        .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert!(headers.get("retry-after").is_some());
    assert_chinese_error(&body);
    let (_, body) = alice.call("GET", "/api/weapp/me", None).await;
    assert_eq!(
        body.pointer("/user/nickname").and_then(Value::as_str),
        Some("昵称4")
    );

    // The limit is per user.
    let mut bob = Client::new(app);
    bob.login("bob").await;
    assert_eq!(bob.set_nickname("bob").await.0, StatusCode::OK);
}

// --- avatar -------------------------------------------------------------------

/// PNG signature followed by filler — the server only looks at the magic bytes.
fn png(size: usize) -> Vec<u8> {
    let mut data = b"\x89PNG\r\n\x1a\n".to_vec();
    data.resize(size, 0x2a);
    data
}

const JPEG: &[u8] = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9";
const WEBP: &[u8] = b"RIFF\x1a\x00\x00\x00WEBPVP8 \x0d\x00\x00\x00\x00\x00";
const GIF: &[u8] = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;";

/// Minimal `multipart/form-data` body with a single file part.
fn multipart(
    boundary: &str,
    field: &str,
    file_name: &str,
    content_type: &str,
    data: &[u8],
) -> Vec<u8> {
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{file_name}\"\r\nContent-Type: {content_type}\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(data);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

fn assert_chinese_error(body: &Value) {
    let message = body.get("error").and_then(Value::as_str).unwrap();
    assert!(
        message
            .chars()
            .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c)),
        "{message}"
    );
}

async fn stored_avatar(state: &AppState) -> String {
    state
        .db
        .lock()
        .await
        .users
        .values()
        .next()
        .unwrap()
        .avatar_url
        .clone()
}

fn avatar_files(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut files: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    files.sort();
    files
}

#[tokio::test]
async fn upload_avatar_detects_the_type_and_keeps_only_the_newest_file() {
    let (app, state) = app();
    let mut alice = Client::new(app);
    let (status, _) = alice.login("alice").await;
    assert_eq!(status, StatusCode::OK);
    let dir = state.config.avatar_dir.clone();

    // A PNG sent with a misleading name and content type is still a PNG.
    let (status, body) = alice.upload("image/jpeg", "photo.jpg", &png(64)).await;
    assert_eq!(status, StatusCode::OK);
    let first = body
        .get("avatarUrl")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();
    assert!(
        first.starts_with("/avatars/") && first.ends_with(".png"),
        "{first}"
    );
    assert!(uuid_like(&first["/avatars/".len()..first.len() - 4]));
    let first_file = dir.join(&first["/avatars/".len()..]);
    assert_eq!(std::fs::read(&first_file).unwrap(), png(64));
    assert_eq!(avatar_files(&dir).len(), 1);

    // The URL is relative so the client prefixes its own API base.
    let (_, body) = alice.call("GET", "/api/weapp/me", None).await;
    assert_eq!(
        body.pointer("/user/avatarUrl").and_then(Value::as_str),
        Some(first.as_str())
    );
    assert_eq!(stored_avatar(&state).await, first);

    // Served back as a PNG by the static file handler.
    let (status, headers, _) = alice.request("GET", &first, None, Vec::new(), &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers.get("content-type").unwrap(), "image/png");

    // A WebP upload replaces it: the old file is deleted, one file remains.
    let (status, body) = alice.upload("application/octet-stream", "blob", WEBP).await;
    assert_eq!(status, StatusCode::OK);
    let second = body
        .get("avatarUrl")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();
    assert!(second.ends_with(".webp"), "{second}");
    assert!(!first_file.exists(), "the previous avatar file is removed");
    let files = avatar_files(&dir);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0], dir.join(&second["/avatars/".len()..]));
    assert_eq!(std::fs::read(&files[0]).unwrap(), WEBP);
    assert_eq!(stored_avatar(&state).await, second);

    // JPEG maps to `.jpg`; a re-login returns the stored avatar.
    let (status, body) = alice.upload("image/png", "x", JPEG).await;
    assert_eq!(status, StatusCode::OK);
    let third = body
        .get("avatarUrl")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();
    assert!(third.ends_with(".jpg"), "{third}");
    assert_eq!(avatar_files(&dir).len(), 1);
    let (status, body) = alice.login("alice").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body.pointer("/user/avatarUrl").and_then(Value::as_str),
        Some(third.as_str())
    );
}

fn uuid_like(text: &str) -> bool {
    text.len() == 36 && text.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

#[tokio::test]
async fn upload_avatar_rejects_unsupported_content() {
    let (app, state) = app();
    let mut alice = Client::new(app);
    alice.login("alice").await;

    // The file name and Content-Type claim an image; the bytes say otherwise.
    for (content_type, data) in [
        ("image/png", &b"<html>not an image</html>"[..]),
        ("image/gif", GIF),
        (
            "image/svg+xml",
            &b"<svg xmlns='http://www.w3.org/2000/svg'/>"[..],
        ),
        ("image/webp", &b"RIFF\x00\x00\x00\x00WAVE"[..]),
        ("image/png", &b""[..]),
    ] {
        let (status, body) = alice.upload(content_type, "fake.png", data).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{content_type}");
        assert_chinese_error(&body);
    }

    // Multipart without an `avatar` part.
    const BOUNDARY: &str = "no-avatar-field";
    let body = multipart(BOUNDARY, "photo", "x.png", "image/png", &png(16));
    let content_type = format!("multipart/form-data; boundary={BOUNDARY}");
    let (status, body) = alice.upload_raw(&content_type, body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_chinese_error(&body);

    // Not multipart at all.
    for (content_type, body) in [
        ("application/json", br#"{"avatar":"..."}"#.to_vec()),
        ("text/plain", png(16)),
    ] {
        let (status, body) = alice.upload_raw(content_type, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{content_type}");
        assert_chinese_error(&body);
    }

    // Nothing was stored.
    assert!(!state.config.avatar_dir.exists());
    assert_eq!(stored_avatar(&state).await, "");
}

#[tokio::test]
async fn upload_avatar_rejects_files_over_two_megabytes() {
    let (app, state) = app();
    let mut alice = Client::new(app);
    alice.login("alice").await;
    const TWO_MB: usize = 2 * 1024 * 1024;

    // Exactly 2MB is still fine.
    let (status, body) = alice.upload("image/png", "edge.png", &png(TWO_MB)).await;
    assert_eq!(status, StatusCode::OK);
    let kept = body
        .get("avatarUrl")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();

    // One byte more is refused while streaming the part…
    let (status, body) = alice.upload("image/png", "big.png", &png(TWO_MB + 1)).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_chinese_error(&body);

    // …as is anything bigger, whether or not a Content-Length is declared.
    let (status, body) = alice
        .upload("image/png", "huge.png", &png(3 * 1024 * 1024))
        .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_chinese_error(&body);
    let mut body = multipart("declared", "avatar", "x.png", "image/png", &png(16));
    body.extend_from_slice(&vec![0; 1024 * 1024]);
    let (status, _, body) = alice
        .request(
            "POST",
            "/api/weapp/avatar",
            Some("multipart/form-data; boundary=declared"),
            body,
            &[("content-length", "10485760")],
        )
        .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_chinese_error(&body);

    // The previous avatar is untouched and no partial file was left behind.
    assert_eq!(stored_avatar(&state).await, kept);
    let files = avatar_files(&state.config.avatar_dir);
    assert_eq!(files.len(), 1);
    assert_eq!(std::fs::metadata(&files[0]).unwrap().len(), TWO_MB as u64);
}

// --- leaderboard / auth / compatibility ----------------------------------------

#[tokio::test]
async fn leaderboard_rows_carry_the_avatar_url() {
    let (app, _) = app();
    let mut alice = Client::new(app.clone());
    let mut bob = Client::new(app);
    alice.login("alice").await;
    bob.login("bob").await;
    let (_, body) = alice.upload("image/png", "a.png", &png(32)).await;
    let avatar = body
        .get("avatarUrl")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();

    let (status, _) = alice.score("cat", 100, "avatar-cat-0001").await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = bob.score("cat", 50, "avatar-cat-00002").await;
    assert_eq!(status, StatusCode::CREATED);

    let (_, body) = alice.call("GET", "/api/games/cat/leaderboard", None).await;
    let top = body.get("top").and_then(Value::as_array).unwrap();
    assert_eq!(top.len(), 2);
    assert_eq!(
        top[0].get("avatarUrl").and_then(Value::as_str),
        Some(avatar.as_str())
    );
    assert_eq!(top[1].get("avatarUrl").and_then(Value::as_str), Some(""));

    // The same handler backs the 红薯猫 board; a rename shows up there too.
    let (status, _) = alice
        .call("POST", "/api/weapp/spcat/feed", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK);
    alice.set_nickname("小明").await;
    let (_, body) = alice
        .call("GET", "/api/games/spcat/leaderboard", None)
        .await;
    let top = body.get("top").and_then(Value::as_array).unwrap();
    assert_eq!(top.len(), 1);
    assert_eq!(top[0].get("nickname").and_then(Value::as_str), Some("小明"));
    assert_eq!(
        top[0].get("avatarUrl").and_then(Value::as_str),
        Some(avatar.as_str())
    );
}

#[tokio::test]
async fn profile_endpoints_require_a_valid_token() {
    let (app, state) = app();
    let mut anonymous = Client::new(app.clone());
    let (status, body) = anonymous.set_nickname("小明").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_chinese_error(&body);
    // Auth is checked before the body is touched, whatever it contains.
    let (status, _) = anonymous.upload("image/png", "a.png", &png(16)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = anonymous
        .upload_raw("application/json", b"{}".to_vec())
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = anonymous.upload_raw("text/plain", Vec::new()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(!state.config.avatar_dir.exists());
    assert_eq!(state.db.lock().await.users.len(), 0);

    // A revoked token is treated like no token at all.
    let mut alice = Client::new(app);
    alice.login("alice").await;
    let (status, _) = alice
        .call("POST", "/api/weapp/logout", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(alice.set_nickname("小明").await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        alice.upload("image/png", "a.png", &png(16)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert!(!state.config.avatar_dir.exists());
}

#[test]
fn users_from_older_db_files_default_to_no_avatar() {
    let user: WeappUser = serde_json::from_value(json!({
        "id": "u1",
        "appid": "wx-test",
        "openid": "openid-u1",
        "unionid": null,
        "nickname": "旧用户",
        "banned": false,
        "createdAt": 1,
        "lastLoginAt": 2,
        "spcatPlayerId": null,
    }))
    .unwrap();
    assert_eq!(user.avatar_url, "");
    let json = serde_json::to_value(&user).unwrap();
    assert_eq!(json.get("avatarUrl").and_then(Value::as_str), Some(""));
}
