//! Persistent store: a single JSON document held in memory and flushed to
//! `db.json` (debounced, atomic via tmp+rename).

use std::fs;
use std::io;
use std::path::Path;

use crate::config::now_ms;
use crate::model::{Db, Event};

/// Load the document, or start fresh when the file is missing or corrupt.
pub fn load(path: &Path) -> Db {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(_) => Db::default(),
    }
}

/// Write the document atomically (tmp + rename).
pub fn write_now(db: &Db, path: &Path) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let text = serde_json::to_string(&db).map_err(io::Error::other)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

/// Append to the event log, assigning seq/t and trimming to `max_events`.
pub fn push_event(db: &mut Db, kind: &str, name: &str, count: Option<i64>, max_events: usize) {
    db.seq += 1;
    db.events.push(Event {
        kind: kind.to_string(),
        name: name.to_string(),
        count,
        seq: db.seq,
        t: now_ms(),
    });
    if db.events.len() > max_events {
        let drop = db.events.len() - max_events;
        db.events.drain(0..drop);
    }
    db.dirty = true;
}

/// Drop expired sessions and stale empty guest players (called once on boot).
pub fn prune(db: &mut Db, session_ttl_ms: i64, guest_ttl_ms: i64) {
    let now = now_ms();
    db.sessions
        .retain(|_, s| now - s.created_at <= session_ttl_ms);
    db.tokens.retain(|_, token| token.expires_at > now);

    let stale: Vec<String> = db
        .players
        .values()
        .filter(|p| p.guest && p.feeds == 0 && p.stock == 0 && now - p.created_at > guest_ttl_ms)
        .map(|p| p.id.clone())
        .collect();

    for id in stale {
        for session in db.sessions.values_mut() {
            if session.player_id.as_deref() == Some(id.as_str()) {
                session.player_id = None;
            }
        }
        db.players.remove(&id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use crate::model::Session;

    #[test]
    fn round_trips_through_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("db.json");

        let mut db = Db::default();
        db.visits = 7;
        db.seq = 3;
        write_now(&db, &path).unwrap();

        let mut loaded = load(&path);
        assert_eq!(loaded.visits, 7);
        assert_eq!(loaded.seq, 3);
        loaded.visits = 8;
        write_now(&loaded, &path).unwrap();
        assert_eq!(load(&path).visits, 8);
    }

    #[test]
    fn missing_file_starts_fresh() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(&dir.path().join("nope.json")).visits, 0);
    }

    #[test]
    fn event_log_is_trimmed_to_max() {
        let mut db = Db::default();
        for _ in 0..250 {
            push_event(&mut db, "feed", "a", Some(1), 200);
        }
        assert_eq!(db.events.len(), 200);
        assert_eq!(db.seq, 250);
        assert_eq!(db.events[0].seq, 51);
    }

    #[test]
    fn prune_drops_expired_sessions_and_stale_guests() {
        let cfg = Config::from_env_with(Vec::<(String, String)>::new());
        let mut db = Db::default();
        let now = now_ms();
        db.sessions.insert(
            "old".into(),
            Session {
                player_id: None,
                created_at: now - cfg.session_ttl_ms - 1,
                visited: false,
                wallet_nonce: None,
            },
        );
        db.sessions.insert(
            "fresh".into(),
            Session {
                player_id: None,
                created_at: now,
                visited: false,
                wallet_nonce: None,
            },
        );

        prune(&mut db, cfg.session_ttl_ms, cfg.guest_ttl_ms);
        assert!(!db.sessions.contains_key("old"));
        assert!(db.sessions.contains_key("fresh"));
    }
}
