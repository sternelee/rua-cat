//! Entry point: HTTP wiring and lifecycle.
//!
//!   SPCAT_DATA_DIR=./data cargo run -p spcat
//!   PORT=8080 cargo run -p spcat
//!
//! Mirrors `server.js` from the Node reference: load + prune on boot, serve,
//! flush on SIGINT/SIGTERM.

use std::time::Duration;

use ruacat::{build_router, config::Config, state::AppState, store};
use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let config = Config::from_env();
    if let Err(e) = config.ensure_data_dir() {
        eprintln!(
            "failed to create data dir {}: {e}",
            config.data_dir.display()
        );
        std::process::exit(1);
    }

    let mut db = store::load(&config.db_file);
    store::prune(&mut db, config.session_ttl_ms, config.guest_ttl_ms);
    let state = AppState::new(db, config.clone());

    let port = config.port;
    let listener = TcpListener::bind(("0.0.0.0", port))
        .await
        .unwrap_or_else(|e| panic!("failed to bind port {port}: {e}"));
    println!("🍠 Sweet Potato Cat replica running at http://localhost:{port}");

    // Debounced flush, same 200ms window as the Node reference.
    let flusher = {
        let state = state.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_millis(200));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tick.tick().await;
                state.flush().await;
            }
        })
    };

    let app = build_router(state.clone());
    let shutdown = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    if let Err(e) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown)
        .await
    {
        eprintln!("server error: {e}");
    }

    flusher.abort();
    state.flush().await;
}
