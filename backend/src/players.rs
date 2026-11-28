//! Player domain logic: creation, daily reset, leaderboard, guest claiming.
//! Pure with respect to HTTP — sessions live in `auth.rs`.

use crate::config::{now_ms, Rules};
use crate::model::{Db, Player};

/// One leaderboard row.
#[derive(Clone, Debug, serde::Serialize)]
pub struct LeaderEntry {
    pub name: String,
    pub feeds: i64,
    /// Only present on the row belonging to the caller.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub me: bool,
}

/// Fields needed to create a player. Guests pass almost nothing.
pub struct NewPlayer {
    pub name: String,
    pub name_lower: Option<String>,
    pub email: Option<String>,
    pub salt: Option<String>,
    pub pass_hash: Option<String>,
    pub guest: bool,
}

/// Next midnight in the configured day-reset timezone.
pub fn next_day_reset(now: i64, tz_offset_min: i64) -> i64 {
    let off = tz_offset_min * 60_000;
    // JS Math.floor on a possibly-negative numerator == Euclidean division.
    let day = (now + off).div_euclid(86_400_000) + 1;
    day * 86_400_000 - off
}

/// Lazily apply the daily reset (new day -> refill free potatoes).
pub fn apply_day_reset(player: &mut Player, now: i64, rules: &Rules, tz_offset_min: i64) {
    if now >= player.day_reset_at {
        player.free_left = rules.free_per_day;
        player.next_free_at = Some(0);
        player.day_reset_at = next_day_reset(now, tz_offset_min);
        player.checked_in = false;
    }
    // No cooldown configured: stale cooldowns from earlier feeds don't apply.
    if rules.free_every_ms == 0 {
        if let Some(value) = player.next_free_at {
            if value != 0 {
                player.next_free_at = None;
            }
        }
    }
}

/// Create and register a player.
pub fn create_player(db: &mut Db, opts: NewPlayer, rules: &Rules, tz_offset_min: i64) -> Player {
    let now = now_ms();
    let name_lower = opts
        .name_lower
        .unwrap_or_else(|| format!("guest_{}", hex::encode(rand::random::<[u8; 6]>())));
    let email_lower = opts.email.as_ref().map(|e| e.to_lowercase());

    let player = Player {
        id: uuid::Uuid::new_v4().to_string(),
        name: opts.name,
        name_lower,
        email: opts.email,
        email_lower,
        salt: opts.salt,
        pass_hash: opts.pass_hash,
        guest: opts.guest,
        feeds: 0,
        stock: 0,
        free_left: rules.free_per_day,
        next_free_at: Some(0),
        day_reset_at: next_day_reset(now, tz_offset_min),
        checked_in: false,
        hold_since: None,
        wallet: None,
        created_at: now,
    };
    db.players.insert(player.id.clone(), player.clone());
    player
}

/// Registered feeders only, best first. Guests never appear here.
pub fn leaderboard(db: &Db) -> Vec<(String, i64)> {
    let mut rows: Vec<(String, i64, i64)> = db
        .players
        .values()
        .filter(|p| p.feeds > 0 && !p.guest)
        .map(|p| (p.name.clone(), p.feeds, p.created_at))
        .collect();
    // feeds desc, then oldest first — same tiebreak as the reference.
    rows.sort_by(|a, b| b.1.cmp(&a.1).then(a.2.cmp(&b.2)));
    rows.into_iter()
        .map(|(name, feeds, _)| (name, feeds))
        .collect()
}

/// 1-based rank of a player on the leaderboard, or `None` when absent.
pub fn rank_of(db: &Db, player: &Player) -> Option<i64> {
    leaderboard(db)
        .iter()
        .position(|(name, _)| *name == player.name)
        .map(|i| i as i64 + 1)
}

pub fn registered_count(db: &Db) -> i64 {
    db.players.values().filter(|p| !p.guest).count() as i64
}

pub fn total_feeds(db: &Db) -> i64 {
    db.players.values().map(|p| p.feeds).sum()
}

/// Merge a guest's progress into a registered account, then delete the guest.
pub fn claim_guest(db: &mut Db, account_id: &str, guest_id: &str) {
    if account_id == guest_id {
        return;
    }
    let Some(guest) = db.players.get(guest_id) else {
        return;
    };
    if !guest.guest {
        return;
    }
    let guest = guest.clone();
    let Some(account) = db.players.get_mut(account_id) else {
        return;
    };
    account.feeds += guest.feeds;
    account.stock += guest.stock;
    account.free_left = account.free_left.min(guest.free_left);
    account.next_free_at = guest.next_free_at;
    db.players.remove(guest_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;

    fn rules() -> Rules {
        Config::from_env_with(Vec::<(String, String)>::new()).rules
    }

    #[test]
    fn next_day_reset_is_midnight_in_the_configured_zone() {
        // 2026-01-01T00:00:00Z, UTC+7 → next reset at 2026-01-01T17:00:00Z
        let now = 1_767_225_600_000;
        assert_eq!(next_day_reset(now, 420), 1_767_286_800_000);
        // Just before midnight UTC+7 it still points at that same midnight.
        let just_before = 1_767_286_799_999;
        assert_eq!(next_day_reset(just_before, 420), 1_767_286_800_000);
    }

    #[test]
    fn day_reset_refills_the_free_quota() {
        let mut db = Db::default();
        let r = rules();
        let mut p = create_player(
            &mut db,
            NewPlayer {
                name: "a".into(),
                name_lower: None,
                email: None,
                salt: None,
                pass_hash: None,
                guest: true,
            },
            &r,
            420,
        );
        p.free_left = 0;
        p.next_free_at = Some(123);
        // Force the reset window to have passed.
        p.day_reset_at = 0;
        apply_day_reset(&mut p, 1_767_225_600_000, &r, 420);
        assert_eq!(p.free_left, r.free_per_day);
        assert_eq!(p.next_free_at, Some(0));
        assert!(!p.checked_in);
    }

    #[test]
    fn leaderboard_skips_guests_and_sorts_by_feeds() {
        let mut db = Db::default();
        let r = rules();
        for (name, guest, feeds) in [("alice", false, 5), ("bob", false, 9), ("g", true, 99)] {
            let mut p = create_player(
                &mut db,
                NewPlayer {
                    name: name.into(),
                    name_lower: Some(name.into()),
                    email: None,
                    salt: None,
                    pass_hash: None,
                    guest,
                },
                &r,
                420,
            );
            p.feeds = feeds;
            db.players.insert(p.id.clone(), p);
        }
        let board = leaderboard(&db);
        assert_eq!(board[0].0, "bob");
        assert_eq!(board[1].0, "alice");
        assert_eq!(board.len(), 2);
    }

    #[test]
    fn claiming_a_guest_merges_progress_and_deletes_it() {
        let mut db = Db::default();
        let r = rules();
        let guest = create_player(
            &mut db,
            NewPlayer {
                name: "Guest".into(),
                name_lower: None,
                email: None,
                salt: None,
                pass_hash: None,
                guest: true,
            },
            &r,
            420,
        );
        let account = create_player(
            &mut db,
            NewPlayer {
                name: "alice".into(),
                name_lower: Some("alice".into()),
                email: None,
                salt: None,
                pass_hash: None,
                guest: false,
            },
            &r,
            420,
        );
        db.players.get_mut(&guest.id).unwrap().feeds = 3;
        db.players.get_mut(&guest.id).unwrap().stock = 2;

        claim_guest(&mut db, &account.id, &guest.id);
        let account = &db.players[&account.id];
        assert_eq!(account.feeds, 3);
        assert_eq!(account.stock, 2);
        assert!(!db.players.contains_key(&guest.id));
    }
}
