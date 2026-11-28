//! End-to-end tests for WeChat login and the three-game record API.
//! The code2Session exchange is replaced by a fake; no external network is used.

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use ruacat::{
    build_router,
    config::Config,
    model::Db,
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
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(token) = &self.token {
            builder = builder.header("authorization", format!("Bearer {token}"));
        }
        let request = match body {
            Some(value) => builder
                .header("content-type", "application/json")
                .body(Body::from(value.to_string()))
                .unwrap(),
            None => builder.body(Body::empty()).unwrap(),
        };
        let response = self.app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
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
