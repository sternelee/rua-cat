//! Shared application state handed to every handler.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde_json::Value;
use tokio::sync::Mutex;

use crate::config::{now_ms, Config};
use crate::model::Db;

/// Errors from the `wx.login` code exchange, classified for HTTP mapping.
#[derive(Debug, Clone)]
pub enum WechatLoginError {
    /// AppID/secret missing in server configuration.
    NotConfigured,
    /// WeChat rejected the code (expired, reused, or wrong app).
    InvalidCode(String),
    /// Network failure, timeout, or an unexpected upstream response.
    Upstream(String),
}

/// Injectable code2Session call. Tests replace it with a fake; production
/// calls `wechat_weapp::Auth::get_session_key`.
pub type Code2Session = Arc<
    dyn Fn(
            &str,
            &str,
            &str,
        ) -> Pin<Box<dyn Future<Output = Result<Value, WechatLoginError>> + Send>>
        + Send
        + Sync,
>;

/// In-memory per-user/per-game sliding-window rate limiter.
#[derive(Default)]
pub struct RateLimiter {
    hits: HashMap<(String, String), Vec<i64>>,
}

impl RateLimiter {
    /// Record a hit. `Ok(())` when allowed; `Err(retry_after_ms)` when limited.
    pub fn check(&mut self, user_id: &str, game: &str, limit: usize, now: i64) -> Result<(), i64> {
        let window_start = now - 60_000;
        let hits = self
            .hits
            .entry((user_id.to_string(), game.to_string()))
            .or_default();
        hits.retain(|t| *t > window_start);
        if hits.len() >= limit {
            let retry = hits.first().map(|t| 60_000 - (now - t)).unwrap_or(1);
            return Err(retry.max(1));
        }
        hits.push(now);
        Ok(())
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<Mutex<Db>>,
    pub config: Arc<Config>,
    pub code2session: Code2Session,
    pub rate_limiter: Arc<Mutex<RateLimiter>>,
}

impl AppState {
    pub fn new(db: Db, config: Config) -> Self {
        let code2session = default_code2session(&config);
        Self::with_code2session(db, config, code2session)
    }

    pub fn with_code2session(db: Db, config: Config, code2session: Code2Session) -> Self {
        Self {
            db: Arc::new(Mutex::new(db)),
            config: Arc::new(config),
            code2session,
            rate_limiter: Arc::new(Mutex::new(RateLimiter::default())),
        }
    }

    /// Write the document back to disk if it changed since the last flush.
    /// Returns `true` when a write happened.
    ///
    /// The lock is held across the write so the "dirty" flag can't be cleared
    /// while another handler is mid-mutation.
    pub async fn flush(&self) -> bool {
        let mut db = self.db.lock().await;
        if !db.dirty {
            return false;
        }
        match crate::store::write_now(&db, &self.config.db_file) {
            Ok(()) => {
                db.dirty = false;
                true
            }
            Err(e) => {
                eprintln!("failed to save db: {e}");
                false
            }
        }
    }

    /// Per-user sliding-window limit of `limit` hits per minute on `key`.
    /// `Ok(())` when allowed; `Err(retry_after_ms)` when limited.
    pub async fn check_rate(&self, user_id: &str, key: &str, limit: usize) -> Result<(), i64> {
        self.rate_limiter
            .lock()
            .await
            .check(user_id, key, limit, now_ms())
    }

    pub async fn check_game_rate(&self, user_id: &str, game: &str) -> Result<(), i64> {
        self.check_rate(user_id, game, self.config.game_rate_per_min)
            .await
    }
}

fn default_code2session(config: &Config) -> Code2Session {
    let appid = config.weapp_appid.clone();
    let secret = config.weapp_secret.clone();
    Arc::new(move |_appid, _secret, code| {
        let appid = appid.clone();
        let secret = secret.clone();
        let code = code.to_string();
        Box::pin(async move {
            let (Some(appid), Some(secret)) = (appid, secret) else {
                return Err(WechatLoginError::NotConfigured);
            };
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                wechat_weapp::Auth::get_session_key(&appid, &secret, &code),
            )
            .await;
            match result {
                Err(_) => Err(WechatLoginError::Upstream("request timed out".into())),
                Ok(Err(e)) => {
                    let msg = e.to_string();
                    let lower = msg.to_lowercase();
                    if lower.contains("invalid code") || lower.contains("code been used") {
                        Err(WechatLoginError::InvalidCode(msg))
                    } else {
                        Err(WechatLoginError::Upstream(msg))
                    }
                }
                Ok(Ok(value)) => Ok(value),
            }
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_limiter_allows_up_to_the_limit() {
        let mut limiter = RateLimiter::default();
        for _ in 0..3 {
            assert!(limiter.check("u", "cat", 3, 1_000).is_ok());
        }
        let retry = limiter.check("u", "cat", 3, 1_000).unwrap_err();
        assert!(retry > 0 && retry <= 60_000);
        // Other games and users are independent.
        assert!(limiter.check("u", "brush", 3, 1_000).is_ok());
        assert!(limiter.check("v", "cat", 3, 1_000).is_ok());
    }

    #[test]
    fn rate_limiter_window_slides() {
        let mut limiter = RateLimiter::default();
        assert!(limiter.check("u", "cat", 1, 0).is_ok());
        assert!(limiter.check("u", "cat", 1, 1_000).is_err());
        assert!(limiter.check("u", "cat", 1, 61_001).is_ok());
    }
}
