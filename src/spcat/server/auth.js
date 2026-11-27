'use strict';
/*
 * Passwords, cookies and sessions. Sessions are keyed by the `spc_sid`
 * cookie; every session may carry one player (registered or guest).
 */
const crypto = require('crypto');
const { SESSION_TTL_MS } = require('./config');
const { db, save } = require('./store');
const { applyDayReset, createPlayer } = require('./players');

// --- passwords (scrypt) ----------------------------------------------------

function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expected) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- cookies / sessions ------------------------------------------------------

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// Look up (and optionally create) the session for this request. Creating one
// also sets the spc_sid cookie on the response.
function getSession(req, res, create) {
  const cookies = parseCookies(req);
  let sid = cookies.spc_sid;
  let sess = sid && db.sessions[sid];
  if (sess && Date.now() - sess.createdAt > SESSION_TTL_MS) {
    delete db.sessions[sid];
    sess = null;
  }
  if (!sess && create) {
    sid = crypto.randomBytes(32).toString('hex');
    sess = { playerId: null, createdAt: Date.now(), visited: false, walletNonce: null };
    db.sessions[sid] = sess;
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie',
      `spc_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
  }
  return { sid, sess };
}

// The logged-in (or guest) player for this request, or null. Applies the
// lazy daily reset.
function currentPlayer(req, res) {
  const { sess } = getSession(req, res, false);
  if (!sess || !sess.playerId) return null;
  const p = db.players[sess.playerId];
  if (!p) return null;
  applyDayReset(p, Date.now());
  return p;
}

// Anonymous visitors get a guest player bound to their session, so anyone
// can feed the cat without an account. Registering later claims its progress.
function ensureGuest(req, res) {
  const { sess } = getSession(req, res, true);
  if (sess.playerId && db.players[sess.playerId]) {
    const p = db.players[sess.playerId];
    applyDayReset(p, Date.now());
    return p;
  }
  const player = createPlayer({ name: 'Guest', guest: true });
  sess.playerId = player.id;
  save();
  return player;
}

// True for a logged-in, non-guest account (wallet/checkin/buy endpoints).
function isRegistered(p) {
  return !!p && !p.guest;
}

module.exports = {
  hashPassword,
  verifyPassword,
  getSession,
  currentPlayer,
  ensureGuest,
  isRegistered,
};
