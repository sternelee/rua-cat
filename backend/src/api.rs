//! The `/api/*` route table. Mirrors `server/api.js` from the Node reference:
//! same routes, same status codes, same JSON shapes.

use std::collections::HashMap;

use axum::body::{Body, Bytes};
use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, Response, StatusCode};
use serde::Serialize;
use serde_json::{json, Value};

use crate::auth;
use crate::config::{now_ms, Config, Rules};
use crate::model::{Db, Player, PublicMe, Session};
use crate::players::{self, NewPlayer};
use crate::solana;
use crate::state::AppState;
use crate::store;

const COOKIE: &str = "cookie";
const USERNAME_MIN: usize = 3;
const USERNAME_MAX: usize = 20;
const PASSWORD_MIN: usize = 8;

// --- response helpers --------------------------------------------------------

#[derive(Serialize)]
struct ErrorResponse {
    error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MeResponse {
    me: PublicMe,
    now: i64,
    rules: Rules,
}

#[derive(Serialize)]
struct IdNameResponse {
    id: String,
    name: String,
}

#[derive(Serialize)]
struct OkResponse {
    ok: bool,
}

#[derive(Serialize)]
struct MeOnlyResponse {
    me: PublicMe,
}

#[derive(Serialize)]
struct MessageResponse {
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FeedResponse {
    feeds: i64,
    kind: String,
    me: PublicMe,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventResponse {
    #[serde(rename = "type")]
    kind: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<i64>,
    seq: i64,
    t: i64,
    mine: bool,
}

#[derive(Serialize)]
struct StatsMe {
    name: String,
    feeds: i64,
    rank: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StatsResponse {
    total_players: i64,
    total_feeders: usize,
    total_feeds: i64,
    total_visits: i64,
    leaderboard: Vec<LeaderRow>,
    me: Option<StatsMe>,
    events: Vec<EventResponse>,
    seq: i64,
}

#[derive(Serialize)]
struct LeaderRow {
    name: String,
    feeds: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    me: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CheckinResponse {
    me: PublicMe,
    usd: i64,
    ready_at: Option<i64>,
}

fn send(status: StatusCode, value: &impl Serialize, cookie: Option<String>) -> Response<Body> {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store");
    if let Some(cookie) = cookie {
        builder = builder.header(header::SET_COOKIE, cookie);
    }
    builder
        .body(Body::from(serde_json::to_vec(value).unwrap_or_default()))
        .unwrap()
}

fn err(status: StatusCode, message: impl Into<String>) -> Response<Body> {
    send(
        status,
        &ErrorResponse {
            error: message.into(),
        },
        None,
    )
}

// --- request helpers --------------------------------------------------------

/// Lenient body parsing: empty or malformed JSON becomes `{}`, like the Node
/// reference does.
pub(crate) fn parse_body(bytes: &Bytes) -> Value {
    if bytes.is_empty() {
        Value::Object(Default::default())
    } else {
        serde_json::from_slice(bytes).unwrap_or_else(|_| Value::Object(Default::default()))
    }
}

pub(crate) fn str_field<'a>(body: &'a Value, key: &str) -> Option<&'a str> {
    body.get(key).and_then(Value::as_str)
}

/// `Buffer.from(array)` semantics: each element coerced to a byte.
fn signature_bytes(body: &Value) -> Option<Vec<u8>> {
    body.get("signature")?.as_array().map(|items| {
        items
            .iter()
            .map(|v| v.as_f64().unwrap_or(0.0) as u8)
            .collect()
    })
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// Resolve the session for this request. Returns `(sid, set_cookie)`.
fn resolve_session(
    db: &mut Db,
    headers: &HeaderMap,
    create: bool,
    cfg: &Config,
) -> (Option<String>, Option<String>) {
    let cookies = auth::parse_cookies(header_str(headers, COOKIE));
    let now = now_ms();
    let mut sid = cookies.get("spc_sid").cloned();

    if let Some(id) = &sid {
        let expired = db
            .sessions
            .get(id)
            .map(|s| now - s.created_at > cfg.session_ttl_ms)
            .unwrap_or(true);
        if expired {
            db.sessions.remove(id);
            sid = None;
        }
    }

    let mut set_cookie = None;
    if sid.is_none() && create {
        let id = auth::new_session_id();
        db.sessions.insert(
            id.clone(),
            Session {
                player_id: None,
                created_at: now,
                visited: false,
                wallet_nonce: None,
            },
        );
        let secure = header_str(headers, "x-forwarded-proto") == Some("https");
        set_cookie = Some(auth::session_cookie(&id, cfg.session_ttl_ms, secure));
        sid = Some(id);
    }
    (sid, set_cookie)
}

/// The logged-in (or guest) player id for this request, with the lazy daily
/// reset applied.
fn current_player(db: &mut Db, sid: Option<&str>, cfg: &Config) -> Option<String> {
    let pid = db.sessions.get(sid?)?.player_id.clone()?;
    let player = db.players.get_mut(&pid)?;
    players::apply_day_reset(player, now_ms(), &cfg.rules, cfg.day_tz_offset_min);
    Some(pid)
}

/// Anonymous visitors get a guest player bound to their session, so anyone can
/// feed the cat without an account. Registering later claims its progress.
fn ensure_guest(db: &mut Db, sid: &str, cfg: &Config) -> String {
    let existing = db.sessions.get(sid).and_then(|s| s.player_id.clone());
    if let Some(pid) = existing {
        if let Some(player) = db.players.get_mut(&pid) {
            players::apply_day_reset(player, now_ms(), &cfg.rules, cfg.day_tz_offset_min);
            return pid;
        }
    }
    let player = players::create_player(
        db,
        NewPlayer {
            name: "Guest".to_string(),
            name_lower: None,
            email: None,
            salt: None,
            pass_hash: None,
            guest: true,
        },
        &cfg.rules,
        cfg.day_tz_offset_min,
    );
    if let Some(session) = db.sessions.get_mut(sid) {
        session.player_id = Some(player.id.clone());
    }
    db.dirty = true;
    player.id
}

fn valid_username(username: &str) -> bool {
    let len = username.chars().count();
    (USERNAME_MIN..=USERNAME_MAX).contains(&len)
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn valid_email(email: &str) -> bool {
    // Same shape as the reference regex: something@something.tld
    let mut parts = email.splitn(2, '@');
    let local = parts.next().unwrap_or_default();
    let Some(domain) = parts.next() else {
        return false;
    };
    !local.is_empty()
        && !domain.is_empty()
        && !email.contains(char::is_whitespace)
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
}

fn wallet_message(name: &str, nonce: &str) -> String {
    format!("Sweet Potato Cat\nLink this wallet to the account \"{name}\".\nNonce: {nonce}")
}

// --- handlers ---------------------------------------------------------------

pub async fn me(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, set_cookie) = resolve_session(&mut db, &headers, true, &cfg);
    let pid = ensure_guest(&mut db, sid.as_deref().unwrap_or_default(), &cfg);
    let me = db.players[&pid].public();
    db.dirty = true;
    send(
        StatusCode::OK,
        &MeResponse {
            me,
            now: now_ms(),
            rules: cfg.rules.clone(),
        },
        set_cookie,
    )
}

pub async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response<Body> {
    let cfg = state.config.clone();
    let body = parse_body(&body);
    let mut db = state.db.lock().await;

    let Some(username) = str_field(&body, "username") else {
        return err(
            StatusCode::BAD_REQUEST,
            "Username: 3–20 letters, numbers or underscores.",
        );
    };
    let Some(email) = str_field(&body, "email") else {
        return err(
            StatusCode::BAD_REQUEST,
            "Please enter a valid email address.",
        );
    };
    let Some(password) = str_field(&body, "password") else {
        return err(StatusCode::BAD_REQUEST, "Password: at least 8 characters.");
    };

    if !valid_username(username) {
        return err(
            StatusCode::BAD_REQUEST,
            "Username: 3–20 letters, numbers or underscores.",
        );
    }
    if !valid_email(email) {
        return err(
            StatusCode::BAD_REQUEST,
            "Please enter a valid email address.",
        );
    }
    if password.chars().count() < PASSWORD_MIN {
        return err(StatusCode::BAD_REQUEST, "Password: at least 8 characters.");
    }

    let name_lower = username.to_lowercase();
    let email_lower = email.to_lowercase();
    for player in db.players.values() {
        if player.name_lower == name_lower {
            return err(StatusCode::CONFLICT, "That username is taken.");
        }
        if player.email_lower.as_deref() == Some(email_lower.as_str()) {
            return err(StatusCode::CONFLICT, "That email is already registered.");
        }
    }

    let (salt, hash) = auth::hash_password(password, None);
    let player = players::create_player(
        &mut db,
        NewPlayer {
            name: username.to_string(),
            name_lower: Some(name_lower),
            email: Some(email_lower.clone()),
            salt: Some(salt),
            pass_hash: Some(hash),
            guest: false,
        },
        &cfg.rules,
        cfg.day_tz_offset_min,
    );

    let (sid, set_cookie) = resolve_session(&mut db, &headers, true, &cfg);

    // Claim guest progress: the session's own guest, plus an optional guest id
    // passed by the client (`claim`).
    let mut claim_ids: Vec<String> = Vec::new();
    if let Some(sid) = &sid {
        if let Some(pid) = db.sessions.get(sid).and_then(|s| s.player_id.clone()) {
            claim_ids.push(pid);
        }
    }
    if let Some(claim) = str_field(&body, "claim") {
        if !claim.is_empty() {
            claim_ids.push(claim.to_string());
        }
    }
    for cid in claim_ids {
        players::claim_guest(&mut db, &player.id, &cid);
    }

    if let Some(sid) = &sid {
        if let Some(session) = db.sessions.get_mut(sid) {
            session.player_id = Some(player.id.clone());
        }
    }
    store::push_event(&mut db, "join", &player.name, None, cfg.max_events);
    db.dirty = true;

    send(
        StatusCode::OK,
        &IdNameResponse {
            id: player.id.clone(),
            name: player.name.clone(),
        },
        set_cookie,
    )
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response<Body> {
    let cfg = state.config.clone();
    let body = parse_body(&body);
    let mut db = state.db.lock().await;

    let (Some(username), Some(password)) =
        (str_field(&body, "username"), str_field(&body, "password"))
    else {
        return err(StatusCode::BAD_REQUEST, "Wrong username or password.");
    };

    let lower = username.to_lowercase();
    let found = db
        .players
        .values()
        .find(|p| p.name_lower == lower || p.email_lower.as_deref() == Some(lower.as_str()))
        .map(|p| {
            (
                p.id.clone(),
                p.name.clone(),
                p.salt.clone(),
                p.pass_hash.clone(),
            )
        });

    let Some((id, name, salt, pass_hash)) = found else {
        return err(StatusCode::UNAUTHORIZED, "Wrong username or password.");
    };
    let (Some(salt), Some(pass_hash)) = (salt, pass_hash) else {
        return err(StatusCode::UNAUTHORIZED, "Wrong username or password.");
    };
    if !auth::verify_password(password, &salt, &pass_hash) {
        return err(StatusCode::UNAUTHORIZED, "Wrong username or password.");
    }

    let (sid, set_cookie) = resolve_session(&mut db, &headers, true, &cfg);
    if let Some(sid) = &sid {
        if let Some(session) = db.sessions.get_mut(sid) {
            session.player_id = Some(id.clone());
        }
    }
    db.dirty = true;

    send(StatusCode::OK, &IdNameResponse { id, name }, set_cookie)
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, _) = resolve_session(&mut db, &headers, false, &cfg);
    if let Some(sid) = &sid {
        if let Some(session) = db.sessions.get_mut(sid) {
            session.player_id = None;
        }
        db.dirty = true;
    }
    send(StatusCode::OK, &OkResponse { ok: true }, None)
}

pub async fn visit(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, set_cookie) = resolve_session(&mut db, &headers, true, &cfg);
    let mut changed = false;
    if let Some(sid) = &sid {
        if let Some(session) = db.sessions.get_mut(sid) {
            if !session.visited {
                session.visited = true;
                db.visits += 1;
                changed = true;
            }
        }
    }
    if changed {
        db.dirty = true;
    }
    send(StatusCode::OK, &OkResponse { ok: true }, set_cookie)
}

pub async fn stats(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, _) = resolve_session(&mut db, &headers, false, &cfg);
    let player_id = current_player(&mut db, sid.as_deref(), &cfg);
    let player = player_id.as_ref().and_then(|id| db.players.get(id));

    let board = players::leaderboard(&db);
    let leaderboard: Vec<LeaderRow> = board
        .into_iter()
        .map(|(name, feeds)| LeaderRow {
            me: player.map(|p| p.name == name).unwrap_or(false),
            name,
            feeds,
        })
        .collect();
    let total_feeders = leaderboard.len();

    // JS `Number(query)`: absent or unparsable -> no events.
    let since = query
        .get("since")
        .and_then(|s| s.trim().parse::<f64>().ok());
    let events: Vec<EventResponse> = match since {
        None => Vec::new(),
        Some(since) => db
            .events
            .iter()
            .filter(|e| (e.seq as f64) > since)
            .map(|e| EventResponse {
                kind: e.kind.clone(),
                name: e.name.clone(),
                count: e.count,
                seq: e.seq,
                t: e.t,
                mine: player.map(|p| p.name == e.name).unwrap_or(false),
            })
            .collect(),
    };
    // `.slice(-100)` keeps the newest 100.
    let events = if events.len() > 100 {
        events[events.len() - 100..].to_vec()
    } else {
        events
    };

    let me = player.map(|p| StatsMe {
        name: p.name.clone(),
        feeds: p.feeds,
        rank: players::rank_of(&db, p),
    });

    send(
        StatusCode::OK,
        &StatsResponse {
            total_players: players::registered_count(&db),
            total_feeders,
            total_feeds: players::total_feeds(&db),
            total_visits: db.visits,
            leaderboard,
            me,
            events,
            seq: db.seq,
        },
        None,
    )
}

pub async fn feed(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, set_cookie) = resolve_session(&mut db, &headers, true, &cfg);
    let pid = ensure_guest(&mut db, sid.as_deref().unwrap_or_default(), &cfg);

    let now = now_ms();
    let rules = &cfg.rules;
    let player = &db.players[&pid];

    let kind = if player.free_left > 0
        && (rules.free_every_ms == 0 || player.next_free_at.unwrap_or(0) <= now)
    {
        "free"
    } else if player.stock > 0 {
        "stock"
    } else {
        return err(
            StatusCode::TOO_MANY_REQUESTS,
            "No free potatoes left today. Buy more, or come back tomorrow.",
        );
    };

    let player = &mut db.players.get_mut(&pid).unwrap();
    match kind {
        "free" => {
            player.free_left -= 1;
            player.next_free_at = if rules.free_every_ms > 0 && player.free_left > 0 {
                Some(now + rules.free_every_ms)
            } else {
                None
            };
        }
        _ => player.stock -= 1,
    }
    player.feeds += 1;
    let name = player.name.clone();
    let response = FeedResponse {
        feeds: player.feeds,
        kind: kind.to_string(),
        me: player.public(),
    };

    store::push_event(&mut db, "feed", &name, Some(1), cfg.max_events);
    db.dirty = true;

    send(StatusCode::OK, &response, set_cookie)
}

pub async fn wallet_nonce(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, set_cookie) = resolve_session(&mut db, &headers, true, &cfg);
    let Some(pid) = current_player(&mut db, sid.as_deref(), &cfg) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    let Some(player) = db.players.get(&pid) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    if !player.is_registered() {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    }
    let name = player.name.clone();

    let nonce = auth::new_nonce();
    if let Some(sid) = &sid {
        if let Some(session) = db.sessions.get_mut(sid) {
            session.wallet_nonce = Some(nonce.clone());
        }
    }
    db.dirty = true;

    send(
        StatusCode::OK,
        &MessageResponse {
            message: wallet_message(&name, &nonce),
        },
        set_cookie,
    )
}

pub async fn wallet_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response<Body> {
    let cfg = state.config.clone();
    let body = parse_body(&body);
    let mut db = state.db.lock().await;
    let (sid, _) = resolve_session(&mut db, &headers, false, &cfg);
    let Some(pid) = current_player(&mut db, sid.as_deref(), &cfg) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    if !db
        .players
        .get(&pid)
        .map(Player::is_registered)
        .unwrap_or(false)
    {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    }

    let (Some(address), Some(signature)) = (str_field(&body, "address"), signature_bytes(&body))
    else {
        return err(StatusCode::BAD_REQUEST, "Something went wrong.");
    };
    let Some(nonce) = sid
        .as_deref()
        .and_then(|sid| db.sessions.get(sid))
        .and_then(|s| s.wallet_nonce.clone())
    else {
        return err(StatusCode::BAD_REQUEST, "Something went wrong.");
    };
    let name = db.players[&pid].name.clone();
    if !solana::verify_wallet_signature(address, &wallet_message(&name, &nonce), &signature) {
        return err(
            StatusCode::BAD_REQUEST,
            "Could not verify the wallet signature.",
        );
    }
    let taken = db
        .players
        .values()
        .any(|q| q.wallet.as_deref() == Some(address) && q.id != pid);
    if taken {
        return err(
            StatusCode::CONFLICT,
            "That wallet is linked to another account.",
        );
    }

    if let Some(player) = db.players.get_mut(&pid) {
        player.wallet = Some(address.to_string());
    }
    if let Some(sid) = &sid {
        if let Some(session) = db.sessions.get_mut(sid) {
            session.wallet_nonce = None;
        }
    }
    db.dirty = true;

    let me = db.players[&pid].public();
    send(StatusCode::OK, &MeOnlyResponse { me }, None)
}

pub async fn wallet_unlink(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, _) = resolve_session(&mut db, &headers, false, &cfg);
    let Some(pid) = current_player(&mut db, sid.as_deref(), &cfg) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    if !db
        .players
        .get(&pid)
        .map(Player::is_registered)
        .unwrap_or(false)
    {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    }

    if let Some(player) = db.players.get_mut(&pid) {
        player.wallet = None;
        player.hold_since = None;
        player.checked_in = false;
    }
    db.dirty = true;

    let me = db.players[&pid].public();
    send(StatusCode::OK, &MeOnlyResponse { me }, None)
}

pub async fn checkin(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, _) = resolve_session(&mut db, &headers, false, &cfg);
    let Some(pid) = current_player(&mut db, sid.as_deref(), &cfg) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    let Some(player) = db.players.get(&pid) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    if !player.is_registered() {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    }
    if player.wallet.is_none() {
        return err(StatusCode::BAD_REQUEST, "Connect a wallet first.");
    }

    // $SPCat holding rewards need an on-chain token. Without one configured
    // the wallet simply holds $0 — same as a non-holder on the live site.
    send(
        StatusCode::OK,
        &CheckinResponse {
            me: player.public(),
            usd: 0,
            ready_at: None,
        },
        None,
    )
}

pub async fn buy_quote(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    buy_gated(&state, &headers).await
}

pub async fn buy_confirm(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    buy_gated(&state, &headers).await
}

async fn buy_gated(state: &AppState, headers: &HeaderMap) -> Response<Body> {
    let cfg = state.config.clone();
    let mut db = state.db.lock().await;
    let (sid, _) = resolve_session(&mut db, headers, false, &cfg);
    let Some(pid) = current_player(&mut db, sid.as_deref(), &cfg) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    let Some(player) = db.players.get(&pid) else {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    };
    if !player.is_registered() {
        return err(StatusCode::UNAUTHORIZED, "Please log in.");
    }
    if player.wallet.is_none() {
        return err(StatusCode::BAD_REQUEST, "Connect a wallet first.");
    }
    err(
        StatusCode::BAD_REQUEST,
        "Buying with $SPCat is not open yet. Come back soon!",
    )
}

/// Fallback for unknown `/api/*` paths.
pub async fn not_found() -> Response<Body> {
    err(StatusCode::NOT_FOUND, "Not found.")
}

/// Health probe used by the smoke test and by container orchestrations.
pub async fn health() -> Response<Body> {
    send(StatusCode::OK, &json!({ "ok": true }), None)
}
