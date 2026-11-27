'use strict';
/*
 * Persistent store: a single JSON document held in memory and flushed to
 * data/db.json (debounced, atomic via tmp+rename).
 */
const fs = require('fs');
const { DB_FILE, DATA_DIR, SESSION_TTL_MS, MAX_EVENTS, GUEST_TTL_MS } = require('./config');

const db = {
  players: {},          // id -> player
  sessions: {},         // sid -> { playerId, createdAt, visited, walletNonce }
  events: [],           // [{ type, name, count?, seq, t }]
  seq: 0,               // monotonically increasing event sequence
  visits: 0,            // unique-visit counter (one per session)
};

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    Object.assign(db, parsed);
  } catch { /* fresh start */ }
}

function writeNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) {
    console.error('failed to save db:', e.message);
  }
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeNow();
  }, 200);
}

// Synchronous flush for process shutdown.
function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeNow();
}

// Append to the event log, assigning seq/t and trimming to MAX_EVENTS.
function pushEvent(ev) {
  db.seq += 1;
  db.events.push({ ...ev, seq: db.seq, t: Date.now() });
  if (db.events.length > MAX_EVENTS) {
    db.events.splice(0, db.events.length - MAX_EVENTS);
  }
}

// Drop expired sessions and stale empty guest players (called once on boot).
function prune() {
  const now = Date.now();
  for (const [sid, s] of Object.entries(db.sessions)) {
    if (now - s.createdAt > SESSION_TTL_MS) delete db.sessions[sid];
  }
  for (const p of Object.values(db.players)) {
    if (p.guest && p.feeds === 0 && p.stock === 0 && now - p.createdAt > GUEST_TTL_MS) {
      for (const s of Object.values(db.sessions)) {
        if (s.playerId === p.id) s.playerId = null;
      }
      delete db.players[p.id];
    }
  }
}

module.exports = { db, load, save, flush, pushEvent, prune };
