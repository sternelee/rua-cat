//! In-memory data model. The JSON shapes match the Node reference exactly,
//! including camelCase key names, so `data/db.json` stays interchangeable.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// A player. Guests are anonymous visitors bound to a session; registered
/// accounts carry credentials.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub id: String,
    pub name: String,
    pub name_lower: String,
    pub email: Option<String>,
    pub email_lower: Option<String>,
    pub salt: Option<String>,
    pub pass_hash: Option<String>,
    pub guest: bool,
    pub feeds: i64,
    pub stock: i64,
    pub free_left: i64,
    pub next_free_at: Option<i64>,
    pub day_reset_at: i64,
    pub checked_in: bool,
    pub hold_since: Option<i64>,
    pub wallet: Option<String>,
    pub created_at: i64,
}

impl Player {
    /// The player shape returned to clients as `me`.
    pub fn public(&self) -> PublicMe {
        PublicMe {
            id: self.id.clone(),
            name: self.name.clone(),
            wallet: self.wallet.clone(),
            stock: self.stock,
            free_left: self.free_left,
            next_free_at: self.next_free_at,
            day_reset_at: self.day_reset_at,
            checked_in: self.checked_in,
            hold_since: self.hold_since,
            guest: self.guest,
        }
    }

    /// True for a logged-in, non-guest account.
    pub fn is_registered(&self) -> bool {
        !self.guest
    }
}

/// The `me` object returned by `/api/me`, `/api/feed`, `/api/wallet`, …
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicMe {
    pub id: String,
    pub name: String,
    pub wallet: Option<String>,
    pub stock: i64,
    pub free_left: i64,
    pub next_free_at: Option<i64>,
    pub day_reset_at: i64,
    pub checked_in: bool,
    pub hold_since: Option<i64>,
    pub guest: bool,
}

/// A session, keyed by the `spc_sid` cookie.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub player_id: Option<String>,
    pub created_at: i64,
    pub visited: bool,
    pub wallet_nonce: Option<String>,
}

/// An entry in the event log ring buffer.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<i64>,
    pub seq: i64,
    pub t: i64,
}

/// The whole persistent document.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Db {
    /// id -> player
    pub players: HashMap<String, Player>,
    /// sid -> session
    pub sessions: HashMap<String, Session>,
    /// Event log, newest last
    pub events: Vec<Event>,
    /// Monotonically increasing event sequence
    pub seq: i64,
    /// Unique-visit counter (one per session)
    pub visits: i64,
    /// WeChat mini-program users, id -> user.
    #[serde(default)]
    pub users: HashMap<String, WeappUser>,
    /// "appid:openid" -> user id (identity index).
    #[serde(default)]
    pub user_by_openid: HashMap<String, String>,
    /// sha256(token) -> token metadata.
    #[serde(default)]
    pub tokens: HashMap<String, WeappToken>,
    /// Client-reported results, bounded to the latest 20 per user/game.
    #[serde(default)]
    pub game_records: Vec<GameRecord>,
    /// "game:userId" -> best result.
    #[serde(default)]
    pub game_bests: HashMap<String, GameBest>,
    /// Set when the document needs to be written back to disk.
    #[serde(skip)]
    pub dirty: bool,
}

/// A WeChat mini-program user. Identified by `(appid, openid)`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeappUser {
    pub id: String,
    pub appid: String,
    pub openid: String,
    pub unionid: Option<String>,
    pub nickname: String,
    /// Avatar URL as served to clients (`/avatars/<uuid>.<ext>`), empty until
    /// the first upload. Older `db.json` files lack the field.
    #[serde(default)]
    pub avatar_url: String,
    pub banned: bool,
    pub created_at: i64,
    pub last_login_at: i64,
    /// Bound 红薯猫 Player id (`guest: false`), created lazily by
    /// `/api/weapp/spcat/me`. `None` until the user first opens 红薯猫.
    #[serde(default)]
    pub spcat_player_id: Option<String>,
}

/// A bearer token issued after a successful `wx.login` exchange.
/// The map key is `sha256(token)`, never the token itself.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeappToken {
    pub user_id: String,
    pub created_at: i64,
    pub expires_at: i64,
}

/// One client-reported game result. The score is **not trusted**;
/// the server only applies sanity bounds and rate limits.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameRecord {
    pub id: String,
    pub user_id: String,
    pub game: String,
    pub score: i64,
    pub duration_ms: Option<i64>,
    pub client_ts: Option<i64>,
    pub submission_id: String,
    pub created_at: i64,
    pub flagged: bool,
}

/// A user's best result for one game.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameBest {
    pub score: i64,
    pub record_id: String,
    pub achieved_at: i64,
}
