//! Three-game records: submission, per-user history, and leaderboards.
//!
//! Scores are client-reported. The server applies sanity bounds and rate
//! limits, but **does not claim to detect forged scores**.

use std::collections::HashMap;

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, Response, StatusCode};
use serde::Serialize;

use crate::api::{parse_body, str_field};
use crate::config::now_ms;
use crate::model::{Db, GameBest, GameRecord};
use crate::state::AppState;
use crate::weapp_auth::authorize;

const MAX_SCORE: i64 = 10_000_000;
const MAX_DURATION_MS: i64 = 86_400_000;
const RECORDS_PER_USER_GAME: usize = 20;
const TRUST_NOTICE: &str = "分数为客户端上报，仅做合理性校验。";

#[derive(Clone, Copy)]
struct GameSpec {
    id: &'static str,
    name: &'static str,
    unit: &'static str,
}

const GAMES: [GameSpec; 3] = [
    GameSpec {
        id: "cat",
        name: "撸猫模拟器",
        unit: "分",
    },
    GameSpec {
        id: "spcat",
        name: "红薯猫",
        unit: "分",
    },
    GameSpec {
        id: "brush",
        name: "Brush Nooli",
        unit: "分",
    },
];

fn game_spec(game: &str) -> Option<GameSpec> {
    GAMES.iter().find(|spec| spec.id == game).copied()
}

#[derive(Serialize)]
struct ErrorResponse {
    error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameInfo {
    id: &'static str,
    name: &'static str,
    unit: &'static str,
    max_score: i64,
    max_duration_ms: i64,
}

#[derive(Serialize)]
struct GamesResponse {
    games: Vec<GameInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BestView {
    score: i64,
    record_id: String,
    achieved_at: i64,
}

impl From<&GameBest> for BestView {
    fn from(best: &GameBest) -> Self {
        Self {
            score: best.score,
            record_id: best.record_id.clone(),
            achieved_at: best.achieved_at,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SubmissionResponse {
    record_id: String,
    best: BestView,
    is_new_best: bool,
    rank: i64,
    deduplicated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordView {
    id: String,
    game: String,
    score: i64,
    duration_ms: Option<i64>,
    client_ts: Option<i64>,
    submission_id: String,
    created_at: i64,
}

impl From<&GameRecord> for RecordView {
    fn from(record: &GameRecord) -> Self {
        Self {
            id: record.id.clone(),
            game: record.game.clone(),
            score: record.score,
            duration_ms: record.duration_ms,
            client_ts: record.client_ts,
            submission_id: record.submission_id.clone(),
            created_at: record.created_at,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordsResponse {
    game: String,
    records: Vec<RecordView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LeaderRow {
    rank: i64,
    nickname: String,
    score: i64,
    achieved_at: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    me: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LeaderMe {
    best: BestView,
    rank: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LeaderboardResponse {
    game: String,
    top: Vec<LeaderRow>,
    me: Option<LeaderMe>,
    notice: &'static str,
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

fn best_key(game: &str, user_id: &str) -> String {
    format!("{game}:{user_id}")
}

/// Sorted `(score desc, achievedAt asc)` view of all game bests.
fn sorted_bests(db: &Db, game: &str) -> Vec<(String, GameBest)> {
    let mut rows: Vec<(String, GameBest)> = db
        .game_bests
        .iter()
        .filter(|(key, _)| key.starts_with(&format!("{game}:")))
        .map(|(key, best)| (key[game.len() + 1..].to_string(), best.clone()))
        .collect();
    rows.sort_by(|a, b| {
        b.1.score
            .cmp(&a.1.score)
            .then(a.1.achieved_at.cmp(&b.1.achieved_at))
            .then(a.0.cmp(&b.0))
    });
    rows
}

fn rank_for(db: &Db, game: &str, user_id: &str) -> Option<i64> {
    sorted_bests(db, game)
        .iter()
        .position(|(id, _)| id == user_id)
        .map(|i| i as i64 + 1)
}

fn submission_response(
    db: &Db,
    game: &str,
    user_id: &str,
    record_id: &str,
) -> Option<SubmissionResponse> {
    let best = db.game_bests.get(&best_key(game, user_id))?;
    Some(SubmissionResponse {
        record_id: record_id.to_string(),
        is_new_best: best.record_id == record_id,
        best: BestView::from(best),
        rank: rank_for(db, game, user_id)?,
        deduplicated: false,
    })
}

pub async fn games() -> Response<Body> {
    let games = GAMES
        .iter()
        .map(|game| GameInfo {
            id: game.id,
            name: game.name,
            unit: game.unit,
            max_score: MAX_SCORE,
            max_duration_ms: MAX_DURATION_MS,
        })
        .collect();
    send(StatusCode::OK, &GamesResponse { games })
}

pub async fn submit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(game): Path<String>,
    body: Bytes,
) -> Response<Body> {
    let user = match authorize(&state, &headers).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    if game_spec(&game).is_none() {
        return err(StatusCode::NOT_FOUND, "Unknown game.");
    }

    let body = parse_body(&body);
    let Some(score) = body.get("score").and_then(serde_json::Value::as_i64) else {
        return err(StatusCode::BAD_REQUEST, "score must be an integer.");
    };
    if !(0..=MAX_SCORE).contains(&score) {
        return err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "score is outside the allowed range.",
        );
    }
    let duration_ms = match body.get("durationMs") {
        None | Some(serde_json::Value::Null) => None,
        Some(value) => match value.as_i64() {
            Some(v) if (0..=MAX_DURATION_MS).contains(&v) => Some(v),
            Some(_) => {
                return err(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "durationMs is outside the allowed range.",
                )
            }
            None => return err(StatusCode::BAD_REQUEST, "durationMs must be an integer."),
        },
    };
    let client_ts = match body.get("clientTs") {
        None | Some(serde_json::Value::Null) => None,
        Some(value) => match value.as_i64() {
            Some(v) => Some(v),
            None => return err(StatusCode::BAD_REQUEST, "clientTs must be an integer."),
        },
    };
    let Some(submission_id) = str_field(&body, "submissionId") else {
        return err(StatusCode::BAD_REQUEST, "submissionId is required.");
    };
    let valid_submission = (8..=64).contains(&submission_id.len())
        && submission_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !valid_submission {
        return err(
            StatusCode::BAD_REQUEST,
            "submissionId has an invalid format.",
        );
    }

    if let Err(retry_after) = state.check_game_rate(&user.id, &game).await {
        let seconds = ((retry_after + 999) / 1000).to_string();
        return Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .header("retry-after", seconds)
            .body(Body::from(
                serde_json::to_vec(&ErrorResponse {
                    error: "Too many submissions. Try again later.".into(),
                })
                .unwrap_or_default(),
            ))
            .unwrap();
    }

    let now = now_ms();
    let mut db = state.db.lock().await;

    // Safe retry: the same client submission id returns the original result.
    if let Some(existing) = db
        .game_records
        .iter()
        .find(|r| r.user_id == user.id && r.game == game && r.submission_id == submission_id)
    {
        let mut response = submission_response(&db, &game, &user.id, &existing.id);
        if let Some(response) = &mut response {
            response.deduplicated = true;
            return send(StatusCode::OK, response);
        }
    }

    let record = GameRecord {
        id: uuid::Uuid::new_v4().to_string(),
        user_id: user.id.clone(),
        game: game.clone(),
        score,
        duration_ms,
        client_ts,
        submission_id: submission_id.to_string(),
        created_at: now,
        flagged: false,
    };
    let key = best_key(&game, &user.id);
    let is_new_best = db
        .game_bests
        .get(&key)
        .map(|b| score > b.score)
        .unwrap_or(true);
    if is_new_best {
        db.game_bests.insert(
            key,
            GameBest {
                score,
                record_id: record.id.clone(),
                achieved_at: now,
            },
        );
    }
    let record_id = record.id.clone();
    db.game_records.push(record);

    // Keep the document bounded: only the latest 20 records per user/game.
    let mut seen = 0usize;
    let mut remove_ids = Vec::new();
    for record in db.game_records.iter().rev() {
        if record.user_id == user.id && record.game == game {
            seen += 1;
            if seen > RECORDS_PER_USER_GAME {
                remove_ids.push(record.id.clone());
            }
        }
    }
    if !remove_ids.is_empty() {
        db.game_records.retain(|r| !remove_ids.contains(&r.id));
    }

    let mut response = submission_response(&db, &game, &user.id, &record_id);
    if let Some(response) = &mut response {
        response.is_new_best = is_new_best;
    }
    db.dirty = true;
    match response {
        Some(response) => send(StatusCode::CREATED, &response),
        None => err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not save the record.",
        ),
    }
}

pub async fn my_records(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(game): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response<Body> {
    let user = match authorize(&state, &headers).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    if game_spec(&game).is_none() {
        return err(StatusCode::NOT_FOUND, "Unknown game.");
    }
    let limit = query
        .get("limit")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(20)
        .clamp(1, 100);

    let db = state.db.lock().await;
    let records: Vec<RecordView> = db
        .game_records
        .iter()
        .rev()
        .filter(|r| r.user_id == user.id && r.game == game)
        .take(limit)
        .map(RecordView::from)
        .collect();
    send(StatusCode::OK, &RecordsResponse { game, records })
}

pub async fn leaderboard(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(game): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response<Body> {
    if game_spec(&game).is_none() {
        return err(StatusCode::NOT_FOUND, "Unknown game.");
    }
    // Leaderboard is public. If a token is supplied it must be valid, since it
    // controls the `me` block and row flags.
    let viewer = if headers.contains_key(header::AUTHORIZATION) {
        match authorize(&state, &headers).await {
            Ok(user) => Some(user),
            Err(response) => return response,
        }
    } else {
        None
    };
    let limit = query
        .get("limit")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(50)
        .clamp(1, 100);

    let db = state.db.lock().await;
    let rows = sorted_bests(&db, &game);
    let top = rows
        .iter()
        .take(limit)
        .enumerate()
        .map(|(index, (user_id, best))| LeaderRow {
            rank: index as i64 + 1,
            nickname: db
                .users
                .get(user_id)
                .map(|u| u.nickname.clone())
                .unwrap_or_else(|| "已注销用户".into()),
            score: best.score,
            achieved_at: best.achieved_at,
            me: viewer.as_ref().map(|u| &u.id == user_id).unwrap_or(false),
        })
        .collect();
    let me = viewer.and_then(|user| {
        let best = db.game_bests.get(&best_key(&game, &user.id))?;
        Some(LeaderMe {
            best: BestView::from(best),
            rank: rank_for(&db, &game, &user.id)?,
        })
    });

    send(
        StatusCode::OK,
        &LeaderboardResponse {
            game,
            top,
            me,
            notice: TRUST_NOTICE,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_whitelist_is_exact() {
        assert!(game_spec("cat").is_some());
        assert!(game_spec("spcat").is_some());
        assert!(game_spec("brush").is_some());
        assert!(game_spec("CAT").is_none());
        assert!(game_spec("../cat").is_none());
        assert!(game_spec("").is_none());
    }

    #[test]
    fn bests_sort_by_score_then_time() {
        let mut db = Db::default();
        for (user, score, at) in [("a", 10, 2), ("b", 20, 3), ("c", 20, 1)] {
            db.game_bests.insert(
                best_key("cat", user),
                GameBest {
                    score,
                    record_id: user.into(),
                    achieved_at: at,
                },
            );
        }
        let rows = sorted_bests(&db, "cat");
        assert_eq!(rows[0].0, "c");
        assert_eq!(rows[1].0, "b");
        assert_eq!(rows[2].0, "a");
        assert_eq!(rank_for(&db, "cat", "a"), Some(3));
    }
}
