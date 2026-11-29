//! Sweet Potato Cat backend — a Rust port of the spcat.xyz replica server.
//!
//! The Node reference lives in `rua-cat/src/spcat/`; the module split here
//! mirrors it one-to-one so the two can be compared side by side:
//!
//! | Node              | Rust              |
//! | ----------------- | ----------------- |
//! | `server/config.js`  | [`config`]        |
//! | `server/store.js`   | [`store`]         |
//! | `server/players.js` | [`players`]       |
//! | `server/auth.js`    | [`auth`]          |
//! | `server/solana.js`  | [`solana`]        |
//! | `server/api.js`     | [`api`]           |
//! | `server/static.js`  | [`static_files`]  |
//!
//! Dependency direction is one-way: `config → model → store → players →
//! auth/solana → api`.

pub mod api;
pub mod auth;
pub mod config;
pub mod games;
pub mod model;
pub mod players;
pub mod solana;
pub mod spcat_weapp;
pub mod state;
pub mod static_files;
pub mod store;
pub mod videos;
pub mod weapp_auth;

use axum::body::Body;
use axum::routing::{get, post};
use axum::{extract::State, http::Method, http::Uri, response::Response, Router};

pub use state::AppState;

/// Build the complete application router.
pub fn build_router(state: AppState) -> Router {
    Router::new()
        // Cat videos
        .route("/api/videos", get(videos::list))
        .route("/videos/:file", get(videos::serve).head(videos::serve))
        // Health probe (not part of the public contract, used by the smoke test).
        .route("/api/health", get(api::health))
        // WeChat mini-program users
        .route("/api/weapp/login", post(weapp_auth::login))
        .route("/api/weapp/me", get(weapp_auth::me))
        .route("/api/weapp/logout", post(weapp_auth::logout))
        // Profile: nickname (JSON) and avatar (multipart, up to 2MB + form
        // overhead, so the global 1MB body limit is raised for this route only).
        .route("/api/weapp/profile", post(weapp_auth::update_profile))
        .route(
            "/api/weapp/avatar",
            post(weapp_auth::upload_avatar).layer(axum::extract::DefaultBodyLimit::max(
                weapp_auth::AVATAR_BODY_LIMIT,
            )),
        )
        // 红薯猫 via WeChat: a bound player whose cumulative feeds show up
        // on /api/games/spcat/leaderboard
        .route("/api/weapp/spcat/me", get(spcat_weapp::me))
        .route("/api/weapp/spcat/feed", post(spcat_weapp::feed))
        // Three games: records and leaderboards
        .route("/api/games", get(games::games))
        .route("/api/games/:game/scores", post(games::submit))
        .route("/api/games/:game/records/me", get(games::my_records))
        .route("/api/games/:game/leaderboard", get(games::leaderboard))
        // Session / profile
        .route("/api/me", get(api::me))
        .route("/api/auth/register", post(api::register))
        .route("/api/auth/login", post(api::login))
        .route("/api/auth/logout", post(api::logout))
        .route("/api/visit", post(api::visit))
        // Stats / feeding
        .route("/api/stats", get(api::stats))
        .route("/api/feed", post(api::feed))
        // Wallet linking
        .route(
            "/api/wallet",
            get(api::wallet_nonce)
                .post(api::wallet_link)
                .delete(api::wallet_unlink),
        )
        // Check-in / buying
        .route("/api/checkin", post(api::checkin))
        .route("/api/buy/quote", post(api::buy_quote))
        .route("/api/buy/confirm", post(api::buy_confirm))
        .fallback(fallback)
        .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024))
        .with_state(state)
}

/// Unknown `/api/*` paths answer JSON; everything else is a static file.
async fn fallback(State(state): State<AppState>, method: Method, uri: Uri) -> Response<Body> {
    if uri.path().starts_with("/api/") {
        return api::not_found().await;
    }
    static_files::serve(&state, &method, &uri).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::StatusCode;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn app() -> Router {
        let dir = tempfile::tempdir().unwrap();
        // Keep the tempdir alive for the duration of the test by leaking it;
        // the router only needs the path to exist while serving.
        let dir: &'static tempfile::TempDir = Box::leak(Box::new(dir));
        std::fs::write(dir.path().join("index.html"), "<h1>Sweet Potato Cat</h1>").unwrap();
        std::fs::create_dir_all(dir.path().join("js")).unwrap();
        std::fs::write(dir.path().join("js/main.js"), "export {}").unwrap();

        let mut cfg = config::Config::from_env_with(Vec::<(String, String)>::new());
        cfg.public_dir = dir.path().to_path_buf();
        cfg.data_dir = dir.path().join("data");
        cfg.db_file = cfg.data_dir.join("db.json");
        build_router(AppState::new(model::Db::default(), cfg))
    }

    #[tokio::test]
    async fn unknown_api_path_is_json_404() {
        let response = app()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/nope")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            response.headers().get("content-type").unwrap(),
            "application/json; charset=utf-8"
        );
    }

    #[tokio::test]
    async fn index_is_served_as_html() {
        let response = app()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        assert!(std::str::from_utf8(&body)
            .unwrap()
            .contains("Sweet Potato Cat"));
    }

    #[tokio::test]
    async fn static_files_get_cache_headers() {
        let response = app()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/js/main.js")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers().get("cache-control").unwrap(), "no-cache");
        assert_eq!(
            response
                .headers()
                .get("access-control-allow-origin")
                .unwrap(),
            "*"
        );
        assert_eq!(
            response.headers().get("content-type").unwrap(),
            "application/javascript; charset=utf-8"
        );
    }

    #[tokio::test]
    async fn path_traversal_is_rejected() {
        let response = app()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/..%2F..%2Fetc%2Fpasswd")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_ne!(response.status(), StatusCode::OK);
    }
}
