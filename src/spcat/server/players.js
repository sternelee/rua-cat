'use strict';
/*
 * Player domain logic: creation, the /api/me view, daily reset, leaderboard.
 * Pure with respect to HTTP — sessions live in auth.js.
 */
const crypto = require('crypto');
const { RULES, DAY_TZ_OFFSET_MIN } = require('./config');
const { db } = require('./store');

// Next midnight in the configured day-reset timezone.
function nextDayReset(now) {
  const off = DAY_TZ_OFFSET_MIN * 60000;
  const day = Math.floor((now + off) / 86400000) + 1;
  return day * 86400000 - off;
}

// Lazily apply the daily reset (new day -> refill free potatoes).
function applyDayReset(p, now) {
  if (now >= p.dayResetAt) {
    p.freeLeft = RULES.freePerDay;
    p.nextFreeAt = 0;
    p.dayResetAt = nextDayReset(now);
    p.checkedIn = false;
  }
  // No cooldown configured: stale cooldowns from earlier feeds don't apply.
  if (RULES.freeEveryMs === 0 && p.nextFreeAt) p.nextFreeAt = null;
}

// The player shape returned to clients as `me`.
function publicMe(p) {
  return {
    id: p.id,
    name: p.name,
    wallet: p.wallet,
    stock: p.stock,
    freeLeft: p.freeLeft,
    nextFreeAt: p.nextFreeAt,
    dayResetAt: p.dayResetAt,
    checkedIn: p.checkedIn,
    holdSince: p.holdSince,
    guest: !!p.guest,
  };
}

// Create and register a player. Guests (anonymous visitors) get no
// credentials; registered accounts pass username/email/password fields.
function createPlayer({ name, nameLower, email = null, salt = null, passHash = null, guest = false }) {
  const now = Date.now();
  const player = {
    id: crypto.randomUUID(),
    name,
    nameLower: nameLower ?? `guest_${crypto.randomBytes(6).toString('hex')}`,
    email,
    emailLower: email ? email.toLowerCase() : null,
    salt,
    passHash,
    guest,
    feeds: 0,
    stock: 0,
    freeLeft: RULES.freePerDay,
    nextFreeAt: 0,
    dayResetAt: nextDayReset(now),
    checkedIn: false,
    holdSince: null,
    wallet: null,
    createdAt: now,
  };
  db.players[player.id] = player;
  return player;
}

// Registered feeders only, best first. Guests never appear here.
function leaderboard() {
  return Object.values(db.players)
    .filter(p => p.feeds > 0 && !p.guest)
    .sort((a, b) => b.feeds - a.feeds || a.createdAt - b.createdAt)
    .map(p => ({ name: p.name, feeds: p.feeds }));
}

function rankOf(p) {
  const i = leaderboard().findIndex(e => e.name === p.name);
  return i < 0 ? null : i + 1;
}

function registeredCount() {
  return Object.values(db.players).filter(q => !q.guest).length;
}

function totalFeeds() {
  return Object.values(db.players).reduce((s, q) => s + q.feeds, 0);
}

// Merge a guest's progress into a registered account, then delete the guest.
function claimGuest(account, guest) {
  if (!guest || !guest.guest || guest.id === account.id) return;
  account.feeds += guest.feeds;
  account.stock += guest.stock;
  account.freeLeft = Math.min(account.freeLeft, guest.freeLeft);
  account.nextFreeAt = guest.nextFreeAt;
  delete db.players[guest.id];
}

module.exports = {
  nextDayReset,
  applyDayReset,
  publicMe,
  createPlayer,
  leaderboard,
  rankOf,
  registeredCount,
  totalFeeds,
  claimGuest,
};
