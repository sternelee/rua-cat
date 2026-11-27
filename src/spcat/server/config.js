'use strict';
/*
 * Central configuration. Everything env-driven lives here so the rest of the
 * codebase never touches process.env directly.
 */
const path = require('path');

// 目录布局（本仓库）：
//   <repo>/src/spcat/server.js        入口
//   <repo>/src/spcat/server/          本目录：后端模块
//   <repo>/src/spcat/public/          网页版静态资源
//   <repo>/data/                      运行时数据（git-ignored）
const SP = path.join(__dirname, '..');
const ROOT = path.join(SP, '..', '..');
const DATA_DIR = process.env.SPCAT_DATA_DIR || path.join(ROOT, 'data');

module.exports = {
  PORT: Number(process.env.PORT || 3000),
  ROOT,
  PUBLIC_DIR: path.join(SP, 'public'),
  DATA_DIR,
  DB_FILE: path.join(DATA_DIR, 'db.json'),

  // Game rules — mirrors the live site's /api/me rules payload.
  RULES: {
    freePerDay: 6,          // free potatoes per day
    // Cooldown between free potatoes. 0 = no wait (the daily quota is the
    // only limit). The frontend reads this from /api/me and adapts.
    freeEveryMs: Number(process.env.SPCAT_FREE_EVERY_MS ?? 0),
    potatoUsd: 0.2,         // price per potato when buying
    holdUsd: 20,            // $SPCat holdings needed for the daily hold bonus
    holdBonus: 16,          // potatoes granted per day for holding
    rewardRanks: 30,        // leaderboard ranks eligible for rewards
    tokenReady: process.env.SPCAT_TOKEN_READY === '1',
    mint: process.env.SPCAT_MINT || null,
  },

  // Day boundary: the live site resets at midnight UTC+7 (17:00 UTC).
  DAY_TZ_OFFSET_MIN: Number(process.env.SPCAT_TZ_OFFSET_MIN || 420),

  SESSION_TTL_MS: 30 * 24 * 3600 * 1000, // 30 days
  MAX_EVENTS: 200,          // event log ring buffer size
  GUEST_TTL_MS: 24 * 3600 * 1000, // empty guests older than this are pruned
};
