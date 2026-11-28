//! Integration tests for the WeChat-authenticated 红薯猫 endpoints:
//! `GET /api/weapp/spcat/me` and `POST /api/weapp/spcat/feed`.
//!
//! The code2Session exchange is replaced by a fake; no external network is
//! used, and the cookie-based API is exercised alongside to prove both
//! worlds keep working together.

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use ruacat::{
    build_router,
    config::{now_ms, Config},
    model::Db,
    state::{AppState, Code2Session, WechatLoginError},
    store,
};
use serde_json::{json, Value};
use tower::ServiceExt;

fn fake_wechat() -> Code2Session {
    Arc::new(|_appid, _secret, code| {
        let code = code.to_string();
        Box::pin(async move {
            match code.as_str() {
                "alice" => Ok(json!({ "openid": "openid-alice" })),
                "bob" => Ok(json!({ "openid": "openid-bob" })),
                _ => Err(WechatLoginError::InvalidCode("unknown test code".into())),
            }
        })
    })
}

fn app_with(extra: &[(&str, &str)]) -> (Router, AppState, &'static tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));
    let mut vars: Vec<(String, String)> = vec![
        ("SPCAT_WEAPP_APPID".into(), "wx-test".into()),
        ("SPCAT_WEAPP_SECRET".into(), "secret-not-logged".into()),
        (
            "SPCAT_DATA_DIR".into(),
            dir.path().to_str().unwrap().to_string(),
        ),
    ];
    vars.extend(
        extra
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string())),
    );
    let mut config = Config::from_env_with(vars);
    config.public_dir = dir.path().to_path_buf();
    let state = AppState::with_code2session(Db::default(), config, fake_wechat());
    (build_router(state.clone()), state, dir)
}

fn app() -> (Router, AppState, &'static tempfile::TempDir) {
    app_with(&[])
}

/// Bearer-aware client that also keeps the latest `spc_sid` cookie, so the
/// cookie-based API can be driven through the same helper.
struct Client {
    app: Router,
    token: Option<String>,
    cookie: Option<String>,
}

impl Client {
    fn new(app: Router) -> Self {
        Self {
            app,
            token: None,
            cookie: None,
        }
    }

    async fn call(&mut self, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(token) = &self.token {
            builder = builder.header("authorization", format!("Bearer {token}"));
        }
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
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// Sends an arbitrary `Authorization` header instead of the stored token.
    async fn call_with_auth(
        &mut self,
        token: Option<&str>,
        method: &str,
        uri: &str,
    ) -> (StatusCode, Value) {
        let saved = self.token.take();
        self.token = token.map(str::to_string);
        let result = self.call(method, uri, None).await;
        self.token = saved;
        result
    }

    async fn login(&mut self, code: &str, nickname: Option<&str>) -> Value {
        let body = match nickname {
            Some(nickname) => json!({ "code": code, "nickname": nickname }),
            None => json!({ "code": code }),
        };
        let (status, body) = self.call("POST", "/api/weapp/login", Some(body)).await;
        assert_eq!(status, StatusCode::OK);
        self.token = body
            .get("token")
            .and_then(Value::as_str)
            .map(str::to_string);
        assert!(self.token.is_some());
        body
    }

    async fn me(&mut self) -> (StatusCode, Value) {
        self.call("GET", "/api/weapp/spcat/me", None).await
    }

    async fn feed(&mut self) -> (StatusCode, Value) {
        self.call("POST", "/api/weapp/spcat/feed", Some(json!({})))
            .await
    }

    async fn leaderboard(&mut self, game: &str) -> Value {
        let (status, body) = self
            .call("GET", &format!("/api/games/{game}/leaderboard"), None)
            .await;
        assert_eq!(status, StatusCode::OK);
        body
    }
}

fn num(value: &Value, path: &[&str]) -> Option<i64> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(key)?;
    }
    cursor.as_i64()
}

fn string(value: &Value, path: &[&str]) -> Option<String> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(key)?;
    }
    cursor.as_str().map(str::to_string)
}

fn boolean(value: &Value, path: &[&str]) -> Option<bool> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(key)?;
    }
    cursor.as_bool()
}

#[tokio::test]
async fn unauthorized_requests_are_rejected() {
    let (app, state, _dir) = app();

    let mut anonymous = Client::new(app.clone());
    let (status, body) = anonymous.me().await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(string(&body, &["error"]).as_deref(), Some("请先登录。"));
    let (status, _) = anonymous.feed().await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Malformed or unknown tokens are treated exactly like no token.
    let mut alice = Client::new(app.clone());
    alice.login("alice", Some("小橘")).await;
    let (status, _) = alice
        .call_with_auth(Some("not-a-token"), "GET", "/api/weapp/spcat/me")
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = alice
        .call_with_auth(Some(&"a".repeat(64)), "POST", "/api/weapp/spcat/feed")
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // A revoked token no longer works.
    let (status, _) = alice
        .call("POST", "/api/weapp/logout", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = alice.me().await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // None of the rejected calls bound a player or fed anything.
    let db = state.db.lock().await;
    assert!(db.players.is_empty());
    assert!(db.users.values().all(|u| u.spcat_player_id.is_none()));
    assert!(db.game_bests.is_empty());
    assert!(db.game_records.is_empty());
}

#[tokio::test]
async fn banned_users_can_neither_bind_nor_feed() {
    let (app, state, _dir) = app();
    let mut alice = Client::new(app);
    let user = alice.login("alice", Some("小橘")).await;
    let user_id = string(&user, &["user", "id"]).unwrap();
    state
        .db
        .lock()
        .await
        .users
        .get_mut(&user_id)
        .unwrap()
        .banned = true;

    let (status, _) = alice.me().await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = alice.feed().await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(state.db.lock().await.players.is_empty());
}

#[tokio::test]
async fn first_me_creates_and_persists_the_binding() {
    let (app, state, dir) = app();
    let mut alice = Client::new(app);
    let user = alice.login("alice", Some("小橘")).await;
    let user_id = string(&user, &["user", "id"]).unwrap();

    let (status, body) = alice.me().await;
    assert_eq!(status, StatusCode::OK);
    let me = body.get("me").unwrap();
    assert_eq!(me.get("guest").and_then(Value::as_bool), Some(false));
    assert_eq!(me.get("name").and_then(Value::as_str), Some("小橘"));
    assert_eq!(me.get("freeLeft").and_then(Value::as_i64), Some(6));
    assert_eq!(me.get("stock").and_then(Value::as_i64), Some(0));
    // A fresh player carries the reference's "ready" marker, like `/api/me`.
    assert_eq!(me.get("nextFreeAt").and_then(Value::as_i64), Some(0));
    assert!(me.get("dayResetAt").and_then(Value::as_i64).unwrap() > now_ms());
    assert!(me.get("wallet") == Some(&Value::Null));
    assert_eq!(num(&body, &["feeds"]), Some(0));
    assert_eq!(body.get("best"), Some(&Value::Null));
    assert_eq!(num(&body, &["rules", "freePerDay"]), Some(6));
    assert_eq!(num(&body, &["rules", "freeEveryMs"]), Some(0));
    assert!(num(&body, &["now"]).unwrap() > 0);
    // camelCase only, like every other response.
    assert!(me.get("free_left").is_none());
    assert!(me.get("spcat_player_id").is_none());
    let player_id = string(me, &["id"]).unwrap();

    {
        let db = state.db.lock().await;
        assert_eq!(db.players.len(), 1);
        let player = &db.players[&player_id];
        assert!(!player.guest);
        assert_eq!(player.name, "小橘");
        assert_eq!(player.name_lower, format!("weapp_{user_id}"));
        assert_ne!(player.name_lower, player.name);
        assert_eq!(player.feeds, 0);
        assert!(player.pass_hash.is_none());
        assert_eq!(
            db.users[&user_id].spcat_player_id.as_deref(),
            Some(player_id.as_str())
        );
        assert!(db.game_records.is_empty());
    }

    // Nothing to rank yet: the leaderboard has no `me` block before a feed.
    let board = alice.leaderboard("spcat").await;
    assert_eq!(board.get("me"), Some(&Value::Null));
    assert!(board
        .get("top")
        .and_then(Value::as_array)
        .unwrap()
        .is_empty());

    // The binding is part of the persisted document (camelCase, reloadable).
    let path = dir.path().join("db.json");
    store::write_now(&*state.db.lock().await, &path).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("\"spcatPlayerId\""), "{text}");
    assert!(!text.contains("\"spcat_player_id\""), "{text}");
    let reloaded = store::load(&path);
    assert_eq!(
        reloaded.users[&user_id].spcat_player_id.as_deref(),
        Some(player_id.as_str())
    );
    assert_eq!(reloaded.players.len(), 1);
}

#[tokio::test]
async fn repeated_me_never_creates_a_second_player() {
    let (app, state, _dir) = app();
    let mut alice = Client::new(app);
    let user = alice.login("alice", Some("小橘")).await;
    let user_id = string(&user, &["user", "id"]).unwrap();

    let (_, first) = alice.me().await;
    let player_id = string(&first, &["me", "id"]).unwrap();
    assert_eq!(state.db.lock().await.players.len(), 1);

    for _ in 0..3 {
        let (status, body) = alice.me().await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(string(&body, &["me", "id"]).unwrap(), player_id);
        assert_eq!(num(&body, &["feeds"]), Some(0));
        assert_eq!(state.db.lock().await.players.len(), 1);
    }

    // A fresh login for the same openid keeps the bound player, and a new
    // nickname updates its display name instead of forking another one.
    alice.login("alice", Some("大橘")).await;
    let (_, body) = alice.me().await;
    assert_eq!(string(&body, &["me", "id"]).unwrap(), player_id);
    assert_eq!(string(&body, &["me", "name"]).as_deref(), Some("大橘"));
    {
        let db = state.db.lock().await;
        assert_eq!(db.players.len(), 1);
        assert_eq!(
            db.players[&player_id].name_lower,
            format!("weapp_{user_id}")
        );
    }

    // A binding lost on the user record is repaired from the unique name_lower.
    state
        .db
        .lock()
        .await
        .users
        .get_mut(&user_id)
        .unwrap()
        .spcat_player_id = None;
    let (_, body) = alice.me().await;
    assert_eq!(string(&body, &["me", "id"]).unwrap(), player_id);
    let db = state.db.lock().await;
    assert_eq!(db.players.len(), 1);
    assert_eq!(
        db.users[&user_id].spcat_player_id.as_deref(),
        Some(player_id.as_str())
    );
}

#[tokio::test]
async fn feed_accumulates_and_ranks_on_the_spcat_leaderboard() {
    let (app, state, _dir) = app();
    let mut alice = Client::new(app.clone());
    let mut bob = Client::new(app.clone());
    let alice_user = alice.login("alice", Some("小橘")).await;
    let bob_user = bob.login("bob", Some("小黑")).await;
    let alice_id = string(&alice_user, &["user", "id"]).unwrap();
    let bob_id = string(&bob_user, &["user", "id"]).unwrap();
    let (_, first) = alice.me().await;
    let alice_player = string(&first, &["me", "id"]).unwrap();
    bob.me().await;

    // Alice feeds once: alone on the board.
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("free"));
    assert_eq!(num(&body, &["feeds"]), Some(1));
    assert_eq!(string(&body, &["me", "id"]).unwrap(), alice_player);
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(5));
    assert_eq!(num(&body, &["best", "score"]), Some(1));
    assert_eq!(num(&body, &["best", "rank"]), Some(1));
    assert!(body.get("error").is_none());

    // Bob feeds three times and takes the lead.
    for feeds in 1..=3 {
        let (status, body) = bob.feed().await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(num(&body, &["feeds"]), Some(feeds));
        // First feed ties Alice at 1 (same-millisecond ties fall back to the
        // user id, so either order is valid); from the second feed Bob leads.
        let rank = num(&body, &["best", "rank"]).unwrap();
        if feeds == 1 {
            assert!((1..=2).contains(&rank), "tie rank {rank}");
        } else {
            assert_eq!(rank, 1);
        }
    }

    // Alice's second feed puts her at rank 2 with score 2.
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(num(&body, &["feeds"]), Some(2));
    assert_eq!(num(&body, &["best", "score"]), Some(2));
    assert_eq!(num(&body, &["best", "rank"]), Some(2));

    // `me` reports the same cumulative total and best.
    let (_, body) = alice.me().await;
    assert_eq!(num(&body, &["feeds"]), Some(2));
    assert_eq!(num(&body, &["best", "score"]), Some(2));
    assert_eq!(num(&body, &["best", "rank"]), Some(2));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(4));

    // The existing leaderboard endpoint shows these scores with no frontend
    // change, and resolves `me.rank` for the bearer user.
    let board = alice.leaderboard("spcat").await;
    assert_eq!(string(&board, &["game"]).as_deref(), Some("spcat"));
    let top = board.get("top").and_then(Value::as_array).unwrap();
    assert_eq!(top.len(), 2);
    assert_eq!(top[0].get("rank").and_then(Value::as_i64), Some(1));
    assert_eq!(string(&top[0], &["nickname"]).as_deref(), Some("小黑"));
    assert_eq!(num(&top[0], &["score"]), Some(3));
    assert!(
        top[0].get("me").is_none(),
        "bob's row is not `me` for alice"
    );
    assert_eq!(top[1].get("rank").and_then(Value::as_i64), Some(2));
    assert_eq!(string(&top[1], &["nickname"]).as_deref(), Some("小橘"));
    assert_eq!(num(&top[1], &["score"]), Some(2));
    assert_eq!(top[1].get("me").and_then(Value::as_bool), Some(true));
    assert_eq!(num(&board, &["me", "rank"]), Some(2));
    assert_eq!(num(&board, &["me", "best", "score"]), Some(2));

    // Bob sees himself on top; anonymous viewers get the rows but no `me`.
    let board = bob.leaderboard("spcat").await;
    assert_eq!(num(&board, &["me", "rank"]), Some(1));
    assert_eq!(top_flag(&board, 0), Some(true));
    let mut anonymous = Client::new(app.clone());
    let board = anonymous.leaderboard("spcat").await;
    assert_eq!(board.get("me"), Some(&Value::Null));
    assert_eq!(board.get("top").and_then(Value::as_array).unwrap().len(), 2);

    // Other games are untouched.
    let board = alice.leaderboard("cat").await;
    assert_eq!(board.get("me"), Some(&Value::Null));
    assert!(board
        .get("top")
        .and_then(Value::as_array)
        .unwrap()
        .is_empty());

    // Storage: best key `spcat:<wechatUserId>`, one record per feed, event log.
    let db = state.db.lock().await;
    let alice_records: Vec<_> = db
        .game_records
        .iter()
        .filter(|r| r.user_id == alice_id && r.game == "spcat")
        .collect();
    assert_eq!(alice_records.len(), 2);
    assert_eq!(alice_records[0].score, 1);
    assert_eq!(alice_records[1].score, 2);
    assert_eq!(
        alice_records[1].submission_id,
        format!("feed-{}", alice_records[1].id)
    );
    let alice_best = &db.game_bests[&format!("spcat:{alice_id}")];
    assert_eq!(alice_best.score, 2);
    assert_eq!(alice_best.record_id, alice_records[1].id);
    assert_eq!(alice_best.achieved_at, alice_records[1].created_at);
    assert_eq!(db.game_bests[&format!("spcat:{bob_id}")].score, 3);
    assert_eq!(db.game_bests.len(), 2);
    assert_eq!(db.players[&alice_player].feeds, 2);
    assert_eq!(db.events.iter().filter(|e| e.kind == "feed").count(), 5);
    let last = db.events.last().unwrap();
    assert_eq!(
        (last.kind.as_str(), last.name.as_str(), last.count),
        ("feed", "小橘", Some(1))
    );
}

fn top_flag(board: &Value, index: usize) -> Option<bool> {
    board.get("top")?.get(index)?.get("me")?.as_bool()
}

#[tokio::test]
async fn feed_follows_the_free_quota_and_stock_rules() {
    let (app, state, _dir) = app();
    let mut alice = Client::new(app);
    alice.login("alice", Some("小橘")).await;
    let (status, body) = alice.me().await;
    assert_eq!(status, StatusCode::OK);
    let player_id = string(&body, &["me", "id"]).unwrap();

    // Six free potatoes a day and no cooldown: `nextFreeAt` stays null.
    for left in (0..6).rev() {
        let (status, body) = alice.feed().await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(string(&body, &["kind"]).as_deref(), Some("free"));
        assert_eq!(num(&body, &["feeds"]), Some(6 - left));
        assert_eq!(num(&body, &["me", "freeLeft"]), Some(left));
        assert_eq!(body.pointer("/me/nextFreeAt"), Some(&Value::Null));
        assert_eq!(num(&body, &["me", "stock"]), Some(0));
        assert_eq!(num(&body, &["best", "score"]), Some(6 - left));
    }

    // Quota exhausted: 429 with the Chinese message, nothing consumed.
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    let error = string(&body, &["error"]).unwrap();
    assert!(error.contains("免费红薯"), "{error}");
    assert!(body.get("feeds").is_none());
    let (_, body) = alice.me().await;
    assert_eq!(num(&body, &["feeds"]), Some(6));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(0));
    assert_eq!(num(&body, &["best", "score"]), Some(6));

    // Purchased stock is spent once the free quota is gone.
    state
        .db
        .lock()
        .await
        .players
        .get_mut(&player_id)
        .unwrap()
        .stock = 2;
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("stock"));
    assert_eq!(num(&body, &["feeds"]), Some(7));
    assert_eq!(num(&body, &["me", "stock"]), Some(1));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(0));
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("stock"));
    assert_eq!(num(&body, &["feeds"]), Some(8));
    assert_eq!(num(&body, &["me", "stock"]), Some(0));
    let (status, _) = alice.feed().await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

    // A new day refills the quota; `me` applies the reset before answering.
    state
        .db
        .lock()
        .await
        .players
        .get_mut(&player_id)
        .unwrap()
        .day_reset_at = 0;
    let (_, body) = alice.me().await;
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(6));
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("free"));
    assert_eq!(num(&body, &["feeds"]), Some(9));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(5));
    assert_eq!(num(&body, &["best", "score"]), Some(9));
    assert_eq!(num(&body, &["best", "rank"]), Some(1));

    // Only successful feeds left a record or an event behind.
    let db = state.db.lock().await;
    assert_eq!(
        db.game_records.iter().filter(|r| r.game == "spcat").count(),
        9
    );
    assert_eq!(db.events.iter().filter(|e| e.kind == "feed").count(), 9);
    assert_eq!(db.players[&player_id].feeds, 9);
}

#[tokio::test]
async fn cooldown_falls_back_to_stock_like_the_cookie_feed() {
    let (app, state, _dir) = app_with(&[("SPCAT_FREE_EVERY_MS", "60000")]);
    let mut alice = Client::new(app);
    let user = alice.login("alice", None).await;
    let (_, body) = alice.me().await;
    let player_id = string(&body, &["me", "id"]).unwrap();
    // Without a nickname the default WeChat nickname becomes the player name.
    assert_eq!(
        string(&body, &["me", "name"]),
        string(&user, &["user", "nickname"])
    );
    assert!(string(&body, &["me", "name"]).unwrap().starts_with("玩家-"));

    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("free"));
    assert!(num(&body, &["me", "nextFreeAt"]).unwrap() > now_ms());
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(5));

    // Inside the cooldown with nothing in stock: 429.
    let (status, _) = alice.feed().await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

    // With stock, the feed falls back to it.
    state
        .db
        .lock()
        .await
        .players
        .get_mut(&player_id)
        .unwrap()
        .stock = 1;
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("stock"));
    assert_eq!(num(&body, &["feeds"]), Some(2));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(5));
    assert_eq!(num(&body, &["me", "stock"]), Some(0));

    // Once the cooldown has passed, free potatoes are used again.
    state
        .db
        .lock()
        .await
        .players
        .get_mut(&player_id)
        .unwrap()
        .next_free_at = Some(now_ms() - 1);
    let (status, body) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("free"));
    assert_eq!(num(&body, &["feeds"]), Some(3));
    assert_eq!(num(&body, &["me", "freeLeft"]), Some(4));
    assert_eq!(num(&body, &["best", "score"]), Some(3));
}

#[tokio::test]
async fn feed_records_are_bounded_to_twenty_per_user() {
    let (app, state, _dir) = app();
    let mut alice = Client::new(app);
    let user = alice.login("alice", Some("小橘")).await;
    let user_id = string(&user, &["user", "id"]).unwrap();
    let (_, body) = alice.me().await;
    let player_id = string(&body, &["me", "id"]).unwrap();
    // Lift the daily quota so 25 feeds fit into one day.
    state
        .db
        .lock()
        .await
        .players
        .get_mut(&player_id)
        .unwrap()
        .free_left = 25;

    for feeds in 1..=25 {
        let (status, body) = alice.feed().await;
        assert_eq!(status, StatusCode::OK, "feed #{feeds}");
        assert_eq!(num(&body, &["feeds"]), Some(feeds));
        assert_eq!(num(&body, &["best", "rank"]), Some(1));
    }

    // History keeps the latest 20 (newest first); the best is the running total.
    let (status, body) = alice
        .call("GET", "/api/games/spcat/records/me?limit=100", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["game"]).as_deref(), Some("spcat"));
    let records = body.get("records").and_then(Value::as_array).unwrap();
    assert_eq!(records.len(), 20);
    assert_eq!(num(&records[0], &["score"]), Some(25));
    assert_eq!(num(&records[19], &["score"]), Some(6));
    assert!(records[0].get("durationMs") == Some(&Value::Null));
    assert!(records[0]
        .get("submissionId")
        .and_then(Value::as_str)
        .unwrap()
        .starts_with("feed-"));
    let board = alice.leaderboard("spcat").await;
    assert_eq!(num(&board, &["me", "best", "score"]), Some(25));
    assert_eq!(num(&board, &["me", "rank"]), Some(1));

    let db = state.db.lock().await;
    assert_eq!(
        db.game_records
            .iter()
            .filter(|r| r.user_id == user_id)
            .count(),
        20
    );
    assert_eq!(db.game_bests[&format!("spcat:{user_id}")].score, 25);
}

#[tokio::test]
async fn cookie_api_keeps_working_alongside_the_weapp_endpoints() {
    let (app, state, _dir) = app();
    let mut alice = Client::new(app.clone());
    alice.login("alice", Some("小橘")).await;
    let (_, first) = alice.me().await;
    let alice_player = string(&first, &["me", "id"]).unwrap();
    assert!(alice.cookie.is_none(), "bearer endpoints set no cookie");
    let (status, _) = alice.feed().await;
    assert_eq!(status, StatusCode::OK);

    // A cookie visitor on the old API still gets its own guest player…
    let mut guest = Client::new(app.clone());
    let (status, body) = guest.call("POST", "/api/feed", Some(json!({}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(string(&body, &["kind"]).as_deref(), Some("free"));
    assert_eq!(num(&body, &["feeds"]), Some(1));
    assert_eq!(boolean(&body, &["me", "guest"]), Some(true));
    assert_ne!(string(&body, &["me", "id"]).unwrap(), alice_player);
    assert!(guest.cookie.is_some(), "the old API still sets spc_sid");

    // …and the stats contract is unchanged: both feeds counted, and only the
    // registered (WeChat-bound) player is on the feeding leaderboard.
    let (status, body) = guest.call("GET", "/api/stats?since=0", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(num(&body, &["totalFeeds"]), Some(2));
    assert_eq!(num(&body, &["totalPlayers"]), Some(1));
    assert_eq!(num(&body, &["totalFeeders"]), Some(1));
    let board = body
        .pointer("/leaderboard")
        .and_then(Value::as_array)
        .unwrap();
    assert_eq!(board.len(), 1);
    assert_eq!(string(&board[0], &["name"]).as_deref(), Some("小橘"));
    assert_eq!(num(&board[0], &["feeds"]), Some(1));
    assert!(body
        .pointer("/events")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .any(|e| e.get("name").and_then(Value::as_str) == Some("小橘")
            && e.get("type").and_then(Value::as_str) == Some("feed")));

    // The WeChat side is unaffected by the cookie guest.
    let (_, body) = alice.me().await;
    assert_eq!(string(&body, &["me", "id"]).unwrap(), alice_player);
    assert_eq!(num(&body, &["feeds"]), Some(1));
    assert_eq!(num(&body, &["best", "score"]), Some(1));
    assert_eq!(state.db.lock().await.game_bests.len(), 1);
}
