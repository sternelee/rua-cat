//! 红薯猫（spcat）微信小程序接口：Bearer 鉴权，与 Cookie 会话完全独立。
//!
//! 微信用户首次访问时绑定到一个 `guest: false` 的红薯猫 Player——昵称即
//! 默认昵称，`name_lower` 固定为唯一的 `weapp_<user.id>`——并把绑定关系
//! 持久化在 `WeappUser.spcat_player_id` 上。
//!
//! - `GET  /api/weapp/spcat/me`   → 当前 Player、累计 `feeds`、规则与排行榜最佳
//! - `POST /api/weapp/spcat/feed` → 沿用旧 `/api/feed` 的免费额度/库存规则，
//!   并把累计 `feeds` 同步到 `game_bests["spcat:<userId>"]`，这样
//!   `/api/games/spcat/leaderboard` 无需改动即可展示这些累计分数。

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderMap, Response, StatusCode};
use serde::Serialize;

use crate::config::{now_ms, Config, Rules};
use crate::games::{best_key, push_record, rank_for};
use crate::model::{Db, GameBest, GameRecord, PublicMe, WeappUser};
use crate::players::{self, NewPlayer};
use crate::state::AppState;
use crate::store;
use crate::weapp_auth::authorize;

/// The game whose leaderboard mirrors cumulative feeds.
const GAME: &str = "spcat";
/// Same message as the cookie-based `/api/feed`.
const NO_POTATO: &str = "今天的免费红薯已经用完，明天再来吧。";
const GENERIC_ERROR: &str = "出了点问题，请稍后重试。";

#[derive(Serialize)]
struct ErrorResponse {
    error: String,
}

/// `{ score, rank }` on the spcat leaderboard.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BestView {
    score: i64,
    rank: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MeResponse {
    me: PublicMe,
    feeds: i64,
    rules: Rules,
    now: i64,
    best: Option<BestView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FeedResponse {
    feeds: i64,
    kind: String,
    me: PublicMe,
    best: BestView,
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

/// The 红薯猫 Player bound to this WeChat user, created on first use.
///
/// Resolution order: the persisted binding → the unique `name_lower` (repairs
/// a dangling binding) → a fresh player. Either way the binding is written
/// back to the user, so repeated calls never fork a second player.
fn ensure_player(db: &mut Db, user: &WeappUser, cfg: &Config) -> String {
    let name_lower = format!("weapp_{}", user.id);
    let existing = user
        .spcat_player_id
        .as_deref()
        .filter(|pid| db.players.contains_key(*pid))
        .map(str::to_string)
        .or_else(|| {
            db.players
                .values()
                .find(|p| p.name_lower == name_lower)
                .map(|p| p.id.clone())
        });

    let Some(pid) = existing else {
        let player = players::create_player(
            db,
            NewPlayer {
                name: user.nickname.clone(),
                name_lower: Some(name_lower),
                email: None,
                salt: None,
                pass_hash: None,
                // Not a cookie-session guest: `guest: false` keeps the player
                // out of `store::prune` and on the registered leaderboard.
                guest: false,
            },
            &cfg.rules,
            cfg.day_tz_offset_min,
        );
        bind(db, &user.id, &player.id);
        db.dirty = true;
        return player.id;
    };

    // Keep the binding and display name aligned with the current user record.
    let mut changed = user.spcat_player_id.as_deref() != Some(pid.as_str());
    if changed {
        bind(db, &user.id, &pid);
    }
    if let Some(player) = db.players.get_mut(&pid) {
        if player.name != user.nickname {
            player.name = user.nickname.clone();
            changed = true;
        }
    }
    if changed {
        db.dirty = true;
    }
    pid
}

fn bind(db: &mut Db, user_id: &str, player_id: &str) {
    if let Some(stored) = db.users.get_mut(user_id) {
        stored.spcat_player_id = Some(player_id.to_string());
    }
}

/// Apply the lazy daily reset; returns `true` when the player changed.
fn reset_for_today(db: &mut Db, pid: &str, now: i64, cfg: &Config) -> bool {
    let Some(player) = db.players.get_mut(pid) else {
        return false;
    };
    let snapshot = (
        player.free_left,
        player.next_free_at,
        player.day_reset_at,
        player.checked_in,
    );
    players::apply_day_reset(player, now, &cfg.rules, cfg.day_tz_offset_min);
    (
        player.free_left,
        player.next_free_at,
        player.day_reset_at,
        player.checked_in,
    ) != snapshot
}

/// The user's `{ score, rank }` on the spcat leaderboard, `None` before the
/// first feed.
fn best_view(db: &Db, user_id: &str) -> Option<BestView> {
    let best = db.game_bests.get(&best_key(GAME, user_id))?;
    Some(BestView {
        score: best.score,
        rank: rank_for(db, GAME, user_id)?,
    })
}

// --- handlers ---------------------------------------------------------------

pub async fn me(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let user = match authorize(&state, &headers).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    let cfg = state.config.clone();
    let now = now_ms();
    let mut db = state.db.lock().await;

    let pid = ensure_player(&mut db, &user, &cfg);
    if reset_for_today(&mut db, &pid, now, &cfg) {
        db.dirty = true;
    }
    let Some(player) = db.players.get(&pid) else {
        return err(StatusCode::INTERNAL_SERVER_ERROR, GENERIC_ERROR);
    };
    send(
        StatusCode::OK,
        &MeResponse {
            me: player.public(),
            feeds: player.feeds,
            rules: cfg.rules.clone(),
            now,
            best: best_view(&db, &user.id),
        },
    )
}

pub async fn feed(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let user = match authorize(&state, &headers).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    let cfg = state.config.clone();
    let rules = &cfg.rules;
    let now = now_ms();
    let mut db = state.db.lock().await;

    let pid = ensure_player(&mut db, &user, &cfg);
    if reset_for_today(&mut db, &pid, now, &cfg) {
        db.dirty = true;
    }

    // Same decision order as the cookie-based `/api/feed`: free quota first
    // (respecting the cooldown), then purchased stock.
    let kind = {
        let Some(player) = db.players.get(&pid) else {
            return err(StatusCode::INTERNAL_SERVER_ERROR, GENERIC_ERROR);
        };
        if player.free_left > 0
            && (rules.free_every_ms == 0 || player.next_free_at.unwrap_or(0) <= now)
        {
            "free"
        } else if player.stock > 0 {
            "stock"
        } else {
            return err(StatusCode::TOO_MANY_REQUESTS, NO_POTATO);
        }
    };

    let Some(player) = db.players.get_mut(&pid) else {
        return err(StatusCode::INTERNAL_SERVER_ERROR, GENERIC_ERROR);
    };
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
    let me = player.public();
    let feeds = player.feeds;
    let name = player.name.clone();

    // The cumulative feed count *is* the spcat score: it replaces whatever the
    // best was (including a client-reported submission), and every feed leaves
    // a GameRecord behind so the history stays inspectable.
    let record_id = uuid::Uuid::new_v4().to_string();
    push_record(
        &mut db,
        GameRecord {
            id: record_id.clone(),
            user_id: user.id.clone(),
            game: GAME.to_string(),
            score: feeds,
            duration_ms: None,
            client_ts: None,
            submission_id: format!("feed-{record_id}"),
            created_at: now,
            flagged: false,
        },
    );
    db.game_bests.insert(
        best_key(GAME, &user.id),
        GameBest {
            score: feeds,
            record_id,
            achieved_at: now,
        },
    );
    let best = best_view(&db, &user.id);

    store::push_event(&mut db, "feed", &name, Some(1), cfg.max_events);
    db.dirty = true;

    match best {
        Some(best) => send(
            StatusCode::OK,
            &FeedResponse {
                feeds,
                kind: kind.to_string(),
                me,
                best,
            },
        ),
        None => err(StatusCode::INTERNAL_SERVER_ERROR, "游戏记录保存失败。"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(id: &str, nickname: &str, bound: Option<&str>) -> WeappUser {
        WeappUser {
            id: id.to_string(),
            appid: "wx-test".into(),
            openid: format!("openid-{id}"),
            unionid: None,
            nickname: nickname.to_string(),
            avatar_url: String::new(),
            banned: false,
            created_at: 0,
            last_login_at: 0,
            spcat_player_id: bound.map(str::to_string),
        }
    }

    fn cfg() -> Config {
        Config::from_env_with(Vec::<(String, String)>::new())
    }

    #[test]
    fn ensure_player_binds_once_and_follows_the_nickname() {
        let mut db = Db::default();
        let cfg = cfg();
        let mut u = user("u1", "小橘", None);
        db.users.insert(u.id.clone(), u.clone());

        let pid = ensure_player(&mut db, &u, &cfg);
        let player = &db.players[&pid];
        assert!(!player.guest);
        assert_eq!(player.name, "小橘");
        assert_eq!(player.name_lower, "weapp_u1");
        assert_ne!(player.name_lower, player.name);
        assert_eq!(
            db.users["u1"].spcat_player_id.as_deref(),
            Some(pid.as_str())
        );
        assert_eq!(db.players.len(), 1);

        // Same binding, same player — even with a stale in-memory user record.
        assert_eq!(ensure_player(&mut db, &u, &cfg), pid);
        assert_eq!(db.players.len(), 1);

        // A nickname change updates the display name without forking a player.
        u.nickname = "大橘".into();
        assert_eq!(ensure_player(&mut db, &u, &cfg), pid);
        assert_eq!(db.players[&pid].name, "大橘");
        assert_eq!(db.players[&pid].name_lower, "weapp_u1");
        assert_eq!(db.players.len(), 1);
    }

    #[test]
    fn ensure_player_repairs_a_dangling_binding() {
        let mut db = Db::default();
        let cfg = cfg();
        let u = user("u1", "小橘", None);
        db.users.insert(u.id.clone(), u.clone());
        let pid = ensure_player(&mut db, &u, &cfg);

        // Binding lost on the user, player still there: rebind, don't duplicate.
        db.users.get_mut("u1").unwrap().spcat_player_id = None;
        assert_eq!(ensure_player(&mut db, &u, &cfg), pid);
        assert_eq!(
            db.users["u1"].spcat_player_id.as_deref(),
            Some(pid.as_str())
        );
        assert_eq!(db.players.len(), 1);

        // Binding pointing at a deleted player: create a fresh one.
        db.players.remove(&pid);
        let fresh = ensure_player(&mut db, &u, &cfg);
        assert_ne!(fresh, pid);
        assert_eq!(db.players.len(), 1);
        assert_eq!(
            db.users["u1"].spcat_player_id.as_deref(),
            Some(fresh.as_str())
        );
    }

    #[test]
    fn day_reset_reports_whether_the_player_changed() {
        let mut db = Db::default();
        let cfg = cfg();
        let u = user("u1", "小橘", None);
        db.users.insert(u.id.clone(), u.clone());
        let pid = ensure_player(&mut db, &u, &cfg);
        let now = now_ms();

        assert!(!reset_for_today(&mut db, &pid, now, &cfg));
        db.players.get_mut(&pid).unwrap().free_left = 0;
        db.players.get_mut(&pid).unwrap().day_reset_at = 0;
        assert!(reset_for_today(&mut db, &pid, now, &cfg));
        assert_eq!(db.players[&pid].free_left, cfg.rules.free_per_day);
    }

    #[test]
    fn best_view_is_none_until_a_best_exists() {
        let mut db = Db::default();
        assert!(best_view(&db, "u1").is_none());
        db.game_bests.insert(
            best_key(GAME, "u1"),
            GameBest {
                score: 3,
                record_id: "r".into(),
                achieved_at: 0,
            },
        );
        assert!(matches!(
            best_view(&db, "u1"),
            Some(BestView { score: 3, rank: 1 })
        ));
    }
}
