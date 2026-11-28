//! WeChat mini-program login and bearer-token sessions.
//!
//! `wx.login` gives the client a one-time `code`; the server exchanges it via
//! code2Session for an `openid`, upserts a user, and issues its own token.
//! The WeChat `session_key` is never stored or returned.

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{header, HeaderMap, Response, StatusCode};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::api::{parse_body, str_field};
use crate::config::now_ms;
use crate::model::WeappUser;
use crate::state::{AppState, WechatLoginError};

#[derive(Serialize)]
struct ErrorResponse {
    error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicUser {
    id: String,
    nickname: String,
    created_at: i64,
    last_login_at: i64,
}

impl From<&WeappUser> for PublicUser {
    fn from(user: &WeappUser) -> Self {
        Self {
            id: user.id.clone(),
            nickname: user.nickname.clone(),
            created_at: user.created_at,
            last_login_at: user.last_login_at,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginResponse {
    token: String,
    user: PublicUser,
    is_new: bool,
    expires_at: i64,
}

#[derive(Serialize)]
struct MeResponse {
    user: PublicUser,
}

#[derive(Serialize)]
struct OkResponse {
    ok: bool,
}

fn send(status: StatusCode, value: &impl Serialize) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(serde_json::to_vec(value).unwrap_or_default()))
        .unwrap()
}

fn err(status: StatusCode, message: impl Into<String>) -> Response<Body> {
    send(
        status,
        &ErrorResponse {
            error: message.into(),
        },
    )
}

/// `sha256(token)` hex — the only form persisted.
pub fn token_hash(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    hex::encode(digest)
}

fn new_token() -> String {
    let mut bytes = [0u8; 32];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut bytes);
    hex::encode(bytes)
}

fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let token = value.strip_prefix("Bearer ")?;
    if token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(token.to_string())
    } else {
        None
    }
}

/// Resolve a bearer token to a non-banned user.
pub async fn authorize(state: &AppState, headers: &HeaderMap) -> Result<WeappUser, Response<Body>> {
    let Some(token) = bearer_token(headers) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Please log in."));
    };
    let hash = token_hash(&token);
    let db = state.db.lock().await;
    let Some(token_info) = db.tokens.get(&hash) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Please log in."));
    };
    if token_info.expires_at <= now_ms() {
        return Err(err(StatusCode::UNAUTHORIZED, "Please log in."));
    }
    let Some(user) = db.users.get(&token_info.user_id) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Please log in."));
    };
    if user.banned {
        return Err(err(StatusCode::FORBIDDEN, "This account is banned."));
    }
    Ok(user.clone())
}

fn default_nickname(openid: &str) -> String {
    let digest = Sha256::digest(openid.as_bytes());
    format!("玩家-{}", &hex::encode(digest)[..6])
}

fn clean_nickname(value: Option<&str>) -> Option<String> {
    let value = value?.trim();
    let len = value.chars().count();
    if (1..=24).contains(&len) {
        Some(value.to_string())
    } else {
        None
    }
}

pub async fn login(State(state): State<AppState>, body: Bytes) -> Response<Body> {
    let body = parse_body(&body);
    let Some(code) = str_field(&body, "code")
        .map(str::trim)
        .filter(|c| !c.is_empty())
    else {
        return err(StatusCode::BAD_REQUEST, "Missing login code.");
    };
    let nickname = clean_nickname(str_field(&body, "nickname"));

    // Network call happens before taking the DB lock.
    let session = (state.code2session)(
        state.config.weapp_appid.as_deref().unwrap_or_default(),
        state.config.weapp_secret.as_deref().unwrap_or_default(),
        code,
    )
    .await;

    let session = match session {
        Ok(value) => value,
        Err(WechatLoginError::NotConfigured) => {
            return err(
                StatusCode::SERVICE_UNAVAILABLE,
                "WeChat login is not configured.",
            )
        }
        Err(WechatLoginError::InvalidCode(_)) => {
            return err(
                StatusCode::UNAUTHORIZED,
                "Login code is invalid or expired.",
            )
        }
        Err(WechatLoginError::Upstream(_)) => {
            return err(
                StatusCode::BAD_GATEWAY,
                "WeChat login is temporarily unavailable.",
            )
        }
    };

    let Some(openid) = session.get("openid").and_then(Value::as_str) else {
        return err(
            StatusCode::BAD_GATEWAY,
            "WeChat login returned an invalid response.",
        );
    };
    let unionid = session
        .get("unionid")
        .and_then(Value::as_str)
        .map(str::to_string);
    let appid = state.config.weapp_appid.clone().unwrap_or_default();
    let identity = format!("{appid}:{openid}");
    let now = now_ms();

    let mut db = state.db.lock().await;
    let (user, is_new) = match db.user_by_openid.get(&identity).cloned() {
        Some(user_id) => {
            let user = db.users.get_mut(&user_id).expect("indexed user exists");
            user.last_login_at = now;
            if unionid.is_some() {
                user.unionid = unionid;
            }
            if let Some(nickname) = nickname {
                user.nickname = nickname;
            }
            (user.clone(), false)
        }
        None => {
            let user = WeappUser {
                id: uuid::Uuid::new_v4().to_string(),
                appid,
                openid: openid.to_string(),
                unionid,
                nickname: nickname.unwrap_or_else(|| default_nickname(openid)),
                banned: false,
                created_at: now,
                last_login_at: now,
            };
            db.user_by_openid.insert(identity, user.id.clone());
            db.users.insert(user.id.clone(), user.clone());
            (user, true)
        }
    };
    if user.banned {
        return err(StatusCode::FORBIDDEN, "This account is banned.");
    }

    let token = new_token();
    let expires_at = now + state.config.weapp_token_ttl_ms;
    db.tokens.insert(
        token_hash(&token),
        crate::model::WeappToken {
            user_id: user.id.clone(),
            created_at: now,
            expires_at,
        },
    );
    db.dirty = true;

    send(
        StatusCode::OK,
        &LoginResponse {
            token,
            user: PublicUser::from(&user),
            is_new,
            expires_at,
        },
    )
}

pub async fn me(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    match authorize(&state, &headers).await {
        Ok(user) => send(
            StatusCode::OK,
            &MeResponse {
                user: PublicUser::from(&user),
            },
        ),
        Err(response) => response,
    }
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let Some(token) = bearer_token(&headers) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    let mut db = state.db.lock().await;
    db.tokens.remove(&token_hash(&token));
    db.dirty = true;
    send(StatusCode::OK, &OkResponse { ok: true })
}
