//! Central configuration. Everything env-driven lives here so the rest of the
//! codebase never touches the environment directly.
//!
//! Mirrors `server/config.js` from the Node reference implementation.

use std::path::PathBuf;
use std::{env, fs};

use serde::Serialize;

/// Game rules — mirrors the live site's `/api/me` rules payload.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    /// Free potatoes per day.
    pub free_per_day: i64,
    /// Cooldown between free potatoes. `0` = no wait (the daily quota is the
    /// only limit). The frontend reads this from `/api/me` and adapts.
    pub free_every_ms: i64,
    /// Price per potato when buying.
    pub potato_usd: f64,
    /// `$SPCat` holdings needed for the daily hold bonus.
    pub hold_usd: f64,
    /// Potatoes granted per day for holding.
    pub hold_bonus: i64,
    /// Leaderboard ranks eligible for rewards.
    pub reward_ranks: i64,
    pub token_ready: bool,
    pub mint: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub public_dir: PathBuf,
    /// 猫视频预置目录；把 mp4/webm/mov 文件放进来即可。
    pub video_dir: PathBuf,
    /// 微信用户头像上传目录，默认 `public_dir/avatars`，由静态服务以 `/avatars/*` 提供。
    pub avatar_dir: PathBuf,
    pub data_dir: PathBuf,
    pub db_file: PathBuf,
    pub rules: Rules,
    /// Day boundary: the live site resets at midnight UTC+7 (17:00 UTC).
    pub day_tz_offset_min: i64,
    pub session_ttl_ms: i64,
    pub max_events: usize,
    pub guest_ttl_ms: i64,
    /// 微信小程序 appid / secret（仅 env 注入，绝不入库或日志）。
    pub weapp_appid: Option<String>,
    pub weapp_secret: Option<String>,
    pub weapp_token_ttl_ms: i64,
    /// 每用户每游戏每分钟最多提交次数。
    pub game_rate_per_min: usize,
}

impl Config {
    /// Build the configuration from the process environment.
    pub fn from_env() -> Self {
        Self::from_env_with(env::vars_os())
    }

    /// Same as [`Config::from_env`] but with an injectable environment, so the
    /// tests don't have to mutate global process state.
    pub fn from_env_with<I, K, V>(vars: I) -> Self
    where
        I: IntoIterator<Item = (K, V)>,
        K: AsRef<std::ffi::OsStr>,
        V: AsRef<std::ffi::OsStr>,
    {
        let mut map: std::collections::HashMap<String, String> = std::collections::HashMap::new();
        for (k, v) in vars {
            let key = k.as_ref().to_string_lossy().into_owned();
            let value = v.as_ref().to_string_lossy().into_owned();
            map.entry(key).or_insert(value);
        }
        let get = |name: &str| map.get(name).cloned();

        let port = get("PORT")
            .and_then(|v| v.trim().parse::<u16>().ok())
            .unwrap_or(3000);

        let data_dir = get("SPCAT_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("data"));
        let db_file = data_dir.join("db.json");

        let public_dir = get("SPCAT_PUBLIC_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("public"));
        let avatar_dir = get("SPCAT_AVATAR_DIR")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| public_dir.join("avatars"));

        let rules = Rules {
            free_per_day: 6,
            free_every_ms: get("SPCAT_FREE_EVERY_MS")
                .and_then(|v| v.trim().parse::<i64>().ok())
                .unwrap_or(0),
            potato_usd: 0.2,
            hold_usd: 20.0,
            hold_bonus: 16,
            reward_ranks: 30,
            token_ready: get("SPCAT_TOKEN_READY").as_deref() == Some("1"),
            mint: get("SPCAT_MINT").filter(|v| !v.is_empty()),
        };

        Self {
            port,
            public_dir,
            video_dir: get("SPCAT_VIDEO_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("videos")),
            avatar_dir,
            data_dir,
            db_file,
            rules,
            day_tz_offset_min: get("SPCAT_TZ_OFFSET_MIN")
                .and_then(|v| v.trim().parse::<i64>().ok())
                .unwrap_or(420),
            session_ttl_ms: 30 * 24 * 3600 * 1000,
            max_events: 200,
            guest_ttl_ms: 24 * 3600 * 1000,
            weapp_appid: get("SPCAT_WEAPP_APPID").filter(|v| !v.is_empty()),
            weapp_secret: get("SPCAT_WEAPP_SECRET").filter(|v| !v.is_empty()),
            weapp_token_ttl_ms: get("SPCAT_WEAPP_TOKEN_TTL_MS")
                .and_then(|v| v.trim().parse::<i64>().ok())
                .unwrap_or(30 * 24 * 3600 * 1000),
            game_rate_per_min: get("SPCAT_GAME_RATE_PER_MIN")
                .and_then(|v| v.trim().parse::<usize>().ok())
                .filter(|v| *v > 0)
                .unwrap_or(10),
        }
    }

    /// Make sure the data directory exists before the first write.
    pub fn ensure_data_dir(&self) -> std::io::Result<()> {
        fs::create_dir_all(&self.data_dir)
    }
}

/// Current time in milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_the_node_reference() {
        let cfg = Config::from_env_with(Vec::<(String, String)>::new());
        assert_eq!(cfg.port, 3000);
        assert_eq!(cfg.rules.free_per_day, 6);
        assert_eq!(cfg.rules.free_every_ms, 0);
        assert!(!cfg.rules.token_ready);
        assert_eq!(cfg.day_tz_offset_min, 420);
        assert_eq!(cfg.max_events, 200);
        assert_eq!(cfg.game_rate_per_min, 10);
        assert!(cfg.weapp_appid.is_none());
        assert_eq!(cfg.avatar_dir, cfg.public_dir.join("avatars"));
    }

    #[test]
    fn env_overrides_are_applied() {
        let cfg = Config::from_env_with(vec![
            ("PORT", "8080"),
            ("SPCAT_FREE_EVERY_MS", "1800000"),
            ("SPCAT_TOKEN_READY", "1"),
            ("SPCAT_MINT", "So11111111111111111111111111111111111111112"),
            ("SPCAT_TZ_OFFSET_MIN", "0"),
            ("SPCAT_DATA_DIR", "/tmp/spx"),
        ]);
        assert_eq!(cfg.port, 8080);
        assert_eq!(cfg.rules.free_every_ms, 1_800_000);
        assert!(cfg.rules.token_ready);
        assert!(cfg.rules.mint.is_some());
        assert_eq!(cfg.day_tz_offset_min, 0);
        assert_eq!(cfg.data_dir, PathBuf::from("/tmp/spx"));
        assert_eq!(cfg.db_file, PathBuf::from("/tmp/spx/db.json"));
    }

    #[test]
    fn avatar_dir_follows_public_dir_unless_overridden() {
        let mut vars = vec![
            ("SPCAT_PUBLIC_DIR", "/srv/site/public"),
            ("SPCAT_AVATAR_DIR", ""),
        ];
        let cfg = Config::from_env_with(vars.clone());
        // An empty override is ignored, like the other `SPCAT_*` paths.
        assert_eq!(cfg.avatar_dir, PathBuf::from("/srv/site/public/avatars"));

        vars[1] = ("SPCAT_AVATAR_DIR", "/var/lib/ruacat/avatars");
        let cfg = Config::from_env_with(vars);
        assert_eq!(cfg.avatar_dir, PathBuf::from("/var/lib/ruacat/avatars"));
    }
}
