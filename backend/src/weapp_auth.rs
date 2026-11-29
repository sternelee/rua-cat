//! WeChat mini-program login, bearer-token sessions, and profile edits
//! (nickname + avatar).
//!
//! `wx.login` gives the client a one-time `code`; the server exchanges it via
//! code2Session for an `openid`, upserts a user, and issues its own token.
//! The WeChat `session_key` is never stored or returned.

use std::path::{Path, PathBuf};

use axum::body::{Body, Bytes};
use axum::extract::multipart::MultipartError;
use axum::extract::{FromRequest, Multipart, Request, State};
use axum::http::{header, HeaderMap, Response, StatusCode};
use serde::{Deserialize, Serialize};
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

/// Avatar file size cap: 2MB.
pub const MAX_AVATAR_BYTES: usize = 2 * 1024 * 1024;
/// Request body cap for `/api/weapp/avatar`: the file cap plus headroom for
/// the multipart boundary and part headers. Bodies beyond this are rejected
/// before any parsing.
pub const AVATAR_BODY_LIMIT: usize = MAX_AVATAR_BYTES + 64 * 1024;
/// Nickname edits per user per minute.
const PROFILE_RATE_PER_MIN: usize = 5;
/// URL prefix of locally stored avatars; the files live in
/// `Config::avatar_dir` and are served by the static file handler.
const AVATAR_URL_PREFIX: &str = "/avatars/";
const AVATAR_TOO_LARGE: &str = "头像不能超过 2MB。";
const AVATAR_BAD_FORMAT: &str = "头像仅支持 PNG、JPG、WebP 图片。";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicUser {
    id: String,
    nickname: String,
    avatar_url: String,
    created_at: i64,
    last_login_at: i64,
}

impl From<&WeappUser> for PublicUser {
    fn from(user: &WeappUser) -> Self {
        Self {
            id: user.id.clone(),
            nickname: user.nickname.clone(),
            avatar_url: user.avatar_url.clone(),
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

#[derive(Deserialize)]
pub struct UpdateProfileRequest {
    pub nickname: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AvatarResponse {
    avatar_url: String,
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

/// `429` with a `Retry-After` header, same shape as the game rate limit.
fn rate_limited(retry_after_ms: i64, message: &str) -> Response<Body> {
    let seconds = ((retry_after_ms + 999) / 1000).to_string();
    Response::builder()
        .status(StatusCode::TOO_MANY_REQUESTS)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::RETRY_AFTER, seconds)
        .body(Body::from(
            serde_json::to_vec(&ErrorResponse {
                error: message.into(),
            })
            .unwrap_or_default(),
        ))
        .unwrap()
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
        return Err(err(StatusCode::UNAUTHORIZED, "请先登录。"));
    };
    let hash = token_hash(&token);
    let db = state.db.lock().await;
    let Some(token_info) = db.tokens.get(&hash) else {
        return Err(err(StatusCode::UNAUTHORIZED, "请先登录。"));
    };
    if token_info.expires_at <= now_ms() {
        return Err(err(StatusCode::UNAUTHORIZED, "请先登录。"));
    }
    let Some(user) = db.users.get(&token_info.user_id) else {
        return Err(err(StatusCode::UNAUTHORIZED, "请先登录。"));
    };
    if user.banned {
        return Err(err(StatusCode::FORBIDDEN, "该账号已被封禁。"));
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
        return err(StatusCode::BAD_REQUEST, "缺少微信登录凭证。");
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
            return err(StatusCode::SERVICE_UNAVAILABLE, "微信登录尚未配置。")
        }
        Err(WechatLoginError::InvalidCode(_)) => {
            return err(StatusCode::UNAUTHORIZED, "微信登录凭证无效或已过期。")
        }
        Err(WechatLoginError::Upstream(_)) => {
            return err(StatusCode::BAD_GATEWAY, "微信登录暂时不可用，请稍后重试。")
        }
    };

    let Some(openid) = session.get("openid").and_then(Value::as_str) else {
        return err(StatusCode::BAD_GATEWAY, "微信登录返回了异常数据。");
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
                avatar_url: String::new(),
                banned: false,
                created_at: now,
                last_login_at: now,
                spcat_player_id: None,
            };
            db.user_by_openid.insert(identity, user.id.clone());
            db.users.insert(user.id.clone(), user.clone());
            (user, true)
        }
    };
    if user.banned {
        return err(StatusCode::FORBIDDEN, "该账号已被封禁。");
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
        return err(StatusCode::UNAUTHORIZED, "请先登录。");
    };
    let mut db = state.db.lock().await;
    db.tokens.remove(&token_hash(&token));
    db.dirty = true;
    send(StatusCode::OK, &OkResponse { ok: true })
}

/// `POST /api/weapp/profile` — set the nickname (trimmed, 1–24 chars).
///
/// The name is also pushed to the bound 红薯猫 Player so both leaderboards
/// agree. `name_lower` stays the unique `weapp_<id>` key.
pub async fn update_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response<Body> {
    let user = match authorize(&state, &headers).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    let nickname = match serde_json::from_slice::<UpdateProfileRequest>(&body) {
        Ok(UpdateProfileRequest {
            nickname: Some(raw),
        }) => match clean_nickname(Some(&raw)) {
            Some(nickname) => nickname,
            None => {
                return err(
                    StatusCode::BAD_REQUEST,
                    "昵称需为 1–24 个字符，且不能全是空白。",
                )
            }
        },
        Ok(UpdateProfileRequest { nickname: None }) => {
            return err(StatusCode::BAD_REQUEST, "缺少昵称。")
        }
        Err(_) => return err(StatusCode::BAD_REQUEST, "请求内容格式不正确。"),
    };
    if let Err(retry_after) = state
        .check_rate(&user.id, "profile", PROFILE_RATE_PER_MIN)
        .await
    {
        return rate_limited(retry_after, "修改太频繁，请稍后再试。");
    }

    let mut db = state.db.lock().await;
    let user = {
        let Some(stored) = db.users.get_mut(&user.id) else {
            return err(StatusCode::UNAUTHORIZED, "请先登录。");
        };
        stored.nickname = nickname.clone();
        stored.clone()
    };
    if let Some(player_id) = user.spcat_player_id.clone() {
        if let Some(player) = db.players.get_mut(&player_id) {
            player.name = nickname;
        }
    }
    db.dirty = true;
    drop(db);

    send(
        StatusCode::OK,
        &MeResponse {
            user: PublicUser::from(&user),
        },
    )
}

/// `POST /api/weapp/avatar` — multipart field `avatar`, stored as
/// `<uuid>.<detected ext>` under `Config::avatar_dir`.
///
/// Only PNG/JPEG/WebP magic bytes are accepted (never the file name or
/// Content-Type), at most [`MAX_AVATAR_BYTES`]; the previous local avatar is
/// removed once the new one is on disk.
pub async fn upload_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    request: Request,
) -> Response<Body> {
    let user = match authorize(&state, &headers).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    // Fail fast on a declared size instead of streaming the body first.
    if content_length(&headers).is_some_and(|len| len > AVATAR_BODY_LIMIT as u64) {
        return err(StatusCode::PAYLOAD_TOO_LARGE, AVATAR_TOO_LARGE);
    }
    // The extractor runs after `authorize` so unauthenticated calls always
    // answer 401, whatever body they carry.
    let mut multipart = match Multipart::from_request(request, &state).await {
        Ok(multipart) => multipart,
        Err(_) => {
            return err(
                StatusCode::BAD_REQUEST,
                "请使用 multipart/form-data 上传头像。",
            )
        }
    };

    let mut data = None;
    loop {
        let mut field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => return multipart_error(&error),
        };
        if field.name() != Some("avatar") {
            continue;
        }
        let mut buffer = Vec::new();
        loop {
            match field.chunk().await {
                Ok(Some(chunk)) => {
                    if buffer.len() + chunk.len() > MAX_AVATAR_BYTES {
                        return err(StatusCode::PAYLOAD_TOO_LARGE, AVATAR_TOO_LARGE);
                    }
                    buffer.extend_from_slice(&chunk);
                }
                Ok(None) => break,
                Err(error) => return multipart_error(&error),
            }
        }
        data = Some(buffer);
        break;
    }
    let Some(data) = data else {
        return err(StatusCode::BAD_REQUEST, "缺少头像文件。");
    };
    let Some(extension) = sniff_image(&data) else {
        return err(StatusCode::BAD_REQUEST, AVATAR_BAD_FORMAT);
    };

    let dir = state.config.avatar_dir.clone();
    let file_name = format!("{}.{extension}", uuid::Uuid::new_v4());
    if let Err(e) = store_avatar(&dir, &file_name, &data).await {
        eprintln!("failed to save avatar {}/{file_name}: {e}", dir.display());
        return err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "头像保存失败，请稍后重试。",
        );
    }
    let avatar_url = format!("{AVATAR_URL_PREFIX}{file_name}");

    let mut db = state.db.lock().await;
    let Some(stored) = db.users.get_mut(&user.id) else {
        return err(StatusCode::UNAUTHORIZED, "请先登录。");
    };
    let previous = std::mem::replace(&mut stored.avatar_url, avatar_url.clone());
    db.dirty = true;
    drop(db);

    // Only the newest avatar is kept; the old file is deleted after the new
    // one is safely on disk and the database points at it.
    if let Some(path) = local_avatar_path(&dir, &previous) {
        if let Err(e) = tokio::fs::remove_file(&path).await {
            eprintln!("failed to remove old avatar {}: {e}", path.display());
        }
    }

    send(StatusCode::OK, &AvatarResponse { avatar_url })
}

fn content_length(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(header::CONTENT_LENGTH)?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()
}

/// Map a multipart parse failure to a JSON error with a Chinese message,
/// keeping axum's status (413 once the body limit is hit).
fn multipart_error(error: &MultipartError) -> Response<Body> {
    let status = error.status();
    let message = match status {
        StatusCode::PAYLOAD_TOO_LARGE => AVATAR_TOO_LARGE,
        StatusCode::BAD_REQUEST => "上传内容解析失败，请使用 multipart/form-data 上传头像。",
        _ => "上传失败，请稍后重试。",
    };
    err(status, message)
}

/// Image type from magic bytes — never the file name or Content-Type.
/// Returns the extension to store the file under.
fn sniff_image(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("png")
    } else if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if data.len() >= 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

/// Write the avatar under its final name, creating the directory on demand.
async fn store_avatar(dir: &Path, file_name: &str, data: &[u8]) -> std::io::Result<()> {
    tokio::fs::create_dir_all(dir).await?;
    tokio::fs::write(dir.join(file_name), data).await
}

/// Filesystem path of a locally stored avatar URL (`/avatars/<name>`), or
/// `None` for external URLs and anything that is not a plain file name.
fn local_avatar_path(dir: &Path, url: &str) -> Option<PathBuf> {
    let name = url.strip_prefix(AVATAR_URL_PREFIX)?;
    let plain_file_name = !name.is_empty()
        && name.len() <= 128
        && !matches!(name, "." | "..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    plain_file_name.then(|| dir.join(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_type_comes_from_magic_bytes() {
        assert_eq!(sniff_image(b"\x89PNG\r\n\x1a\nrest"), Some("png"));
        assert_eq!(sniff_image(b"\xff\xd8\xff\xe0JFIF"), Some("jpg"));
        assert_eq!(sniff_image(b"RIFF\x00\x00\x00\x00WEBPVP8 "), Some("webp"));
        // RIFF container, but not WebP.
        assert_eq!(sniff_image(b"RIFF\x00\x00\x00\x00WAVE"), None);
        assert_eq!(sniff_image(b"GIF89a"), None);
        assert_eq!(
            sniff_image(b"<svg xmlns='http://www.w3.org/2000/svg'>"),
            None
        );
        assert_eq!(sniff_image(b"RIFF"), None);
        assert_eq!(sniff_image(b""), None);
    }

    #[test]
    fn local_avatar_paths_stay_inside_the_avatar_dir() {
        let dir = Path::new("/srv/avatars");
        assert_eq!(
            local_avatar_path(dir, "/avatars/a-1_2.png"),
            Some(PathBuf::from("/srv/avatars/a-1_2.png"))
        );
        assert_eq!(local_avatar_path(dir, "https://cdn.example/a.png"), None);
        assert_eq!(local_avatar_path(dir, ""), None);
        assert_eq!(local_avatar_path(dir, "/avatars/"), None);
        assert_eq!(local_avatar_path(dir, "/avatars/../../etc/passwd"), None);
        assert_eq!(local_avatar_path(dir, "/avatars/.."), None);
    }

    #[test]
    fn content_length_header_is_parsed_leniently() {
        let mut headers = HeaderMap::new();
        headers.insert(header::CONTENT_LENGTH, " 123 ".parse().unwrap());
        assert_eq!(content_length(&headers), Some(123));
        headers.insert(header::CONTENT_LENGTH, "abc".parse().unwrap());
        assert_eq!(content_length(&headers), None);
        assert_eq!(content_length(&HeaderMap::new()), None);
    }
}
