'use strict';
/*
 * The /api/* route table. Each handler receives (req, res, body, player,
 * query) and returns a response object, or err(status, message). Handlers
 * that need a player but allow guests call ensureGuest() themselves.
 */
const crypto = require('crypto');
const { RULES } = require('./config');
const { db, save, pushEvent } = require('./store');
const {
  publicMe,
  createPlayer,
  leaderboard,
  rankOf,
  registeredCount,
  totalFeeds,
  claimGuest,
} = require('./players');
const {
  hashPassword,
  verifyPassword,
  getSession,
  currentPlayer,
  ensureGuest,
  isRegistered,
} = require('./auth');
const { verifyWalletSignature } = require('./solana');

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function err(status, message) {
  return { __status: status, error: message };
}

function walletMessage(name, nonce) {
  return `Sweet Potato Cat\nLink this wallet to the account "${name}".\nNonce: ${nonce}`;
}

const routes = {
  // --- session / profile ---------------------------------------------------

  'GET /api/me'(req, res) {
    const p = ensureGuest(req, res);
    return { me: publicMe(p), now: Date.now(), rules: RULES };
  },

  'POST /api/auth/register'(req, res, body) {
    const { username, email, password } = body || {};
    if (typeof username !== 'string' || !USERNAME_RE.test(username))
      return err(400, 'Username: 3–20 letters, numbers or underscores.');
    if (typeof email !== 'string' || !EMAIL_RE.test(email))
      return err(400, 'Please enter a valid email address.');
    if (typeof password !== 'string' || password.length < 8)
      return err(400, 'Password: at least 8 characters.');
    const nameLower = username.toLowerCase();
    const emailLower = email.toLowerCase();
    for (const q of Object.values(db.players)) {
      if (q.nameLower === nameLower) return err(409, 'That username is taken.');
      if (q.emailLower && q.emailLower === emailLower)
        return err(409, 'That email is already registered.');
    }
    const { salt, hash } = hashPassword(password);
    const player = createPlayer({ name: username, nameLower, email: emailLower, salt, passHash: hash });
    const { sess } = getSession(req, res, true);
    // Claim guest progress: the session's own guest, plus an optional
    // guest id passed by the client (`claim`).
    const claimIds = new Set();
    if (sess.playerId) claimIds.add(sess.playerId);
    if (typeof body.claim === 'string' && body.claim) claimIds.add(body.claim);
    for (const cid of claimIds) claimGuest(player, db.players[cid]);
    sess.playerId = player.id;
    pushEvent({ type: 'join', name: player.name });
    save();
    return { id: player.id, name: player.name };
  },

  'POST /api/auth/login'(req, res, body) {
    const { username, password } = body || {};
    if (typeof username !== 'string' || typeof password !== 'string')
      return err(400, 'Wrong username or password.');
    const lower = username.toLowerCase();
    const p = Object.values(db.players)
      .find(q => q.nameLower === lower || q.emailLower === lower);
    if (!p || p.guest || !verifyPassword(password, p.salt, p.passHash))
      return err(401, 'Wrong username or password.');
    const { sess } = getSession(req, res, true);
    sess.playerId = p.id;
    save();
    return { id: p.id, name: p.name };
  },

  'POST /api/auth/logout'(req, res) {
    const { sess } = getSession(req, res, false);
    if (sess) {
      sess.playerId = null;
      save();
    }
    return { ok: true };
  },

  'POST /api/visit'(req, res) {
    const { sess } = getSession(req, res, true);
    if (!sess.visited) {
      sess.visited = true;
      db.visits += 1;
      save();
    }
    return { ok: true };
  },

  // --- stats / feeding -------------------------------------------------------

  'GET /api/stats'(req, res, body, p, query) {
    const since = query.has('since') ? Number(query.get('since')) : null;
    const board = leaderboard().map(e => ({
      ...e,
      ...(p && e.name === p.name ? { me: true } : {}),
    }));
    const events = since === null || Number.isNaN(since)
      ? []
      : db.events
          .filter(e => e.seq > since)
          .slice(-100)
          .map(e => ({ ...e, mine: !!p && e.name === p.name }));
    return {
      totalPlayers: registeredCount(),
      totalFeeders: board.length,
      totalFeeds: totalFeeds(),
      totalVisits: db.visits,
      leaderboard: board,
      me: p ? { name: p.name, feeds: p.feeds, rank: rankOf(p) } : null,
      events,
      seq: db.seq,
    };
  },

  'POST /api/feed'(req, res) {
    const p = ensureGuest(req, res);
    const now = Date.now();
    let kind;
    if (p.freeLeft > 0 && (RULES.freeEveryMs === 0 || (p.nextFreeAt ?? 0) <= now)) {
      p.freeLeft -= 1;
      p.nextFreeAt = RULES.freeEveryMs > 0 && p.freeLeft > 0 ? now + RULES.freeEveryMs : null;
      kind = 'free';
    } else if (p.stock > 0) {
      p.stock -= 1;
      kind = 'stock';
    } else {
      return err(429, 'No free potatoes left today. Buy more, or come back tomorrow.');
    }
    p.feeds += 1;
    pushEvent({ type: 'feed', name: p.name, count: 1 });
    save();
    return { feeds: p.feeds, kind, me: publicMe(p) };
  },

  // --- wallet linking (registered accounts only) ------------------------------

  'GET /api/wallet'(req, res, body, p) {
    if (!isRegistered(p)) return err(401, 'Please log in.');
    const { sess } = getSession(req, res, true);
    sess.walletNonce = crypto.randomBytes(16).toString('hex');
    save();
    return { message: walletMessage(p.name, sess.walletNonce) };
  },

  'POST /api/wallet'(req, res, body, p) {
    if (!isRegistered(p)) return err(401, 'Please log in.');
    const { address, signature } = body || {};
    if (typeof address !== 'string' || !Array.isArray(signature))
      return err(400, 'Something went wrong.');
    const { sess } = getSession(req, res, false);
    if (!sess || !sess.walletNonce) return err(400, 'Something went wrong.');
    if (!verifyWalletSignature(address, walletMessage(p.name, sess.walletNonce), signature))
      return err(400, 'Could not verify the wallet signature.');
    for (const q of Object.values(db.players)) {
      if (q.wallet === address && q.id !== p.id)
        return err(409, 'That wallet is linked to another account.');
    }
    p.wallet = address;
    sess.walletNonce = null;
    save();
    return { me: publicMe(p) };
  },

  'DELETE /api/wallet'(req, res, body, p) {
    if (!isRegistered(p)) return err(401, 'Please log in.');
    p.wallet = null;
    p.holdSince = null;
    p.checkedIn = false;
    save();
    return { me: publicMe(p) };
  },

  // --- check-in / buying -------------------------------------------------------

  'POST /api/checkin'(req, res, body, p) {
    if (!isRegistered(p)) return err(401, 'Please log in.');
    if (!p.wallet) return err(400, 'Connect a wallet first.');
    // $SPCat holding rewards need an on-chain token. Without one configured
    // the wallet simply holds $0 — same as a non-holder on the live site.
    return { me: publicMe(p), usd: 0, readyAt: null };
  },

  'POST /api/buy/quote'(req, res, body, p) {
    if (!isRegistered(p)) return err(401, 'Please log in.');
    if (!p.wallet) return err(400, 'Connect a wallet first.');
    return err(400, 'Buying with $SPCat is not open yet. Come back soon!');
  },

  'POST /api/buy/confirm'(req, res, body, p) {
    if (!isRegistered(p)) return err(401, 'Please log in.');
    return err(400, 'Buying with $SPCat is not open yet. Come back soon!');
  },
};

// --- HTTP plumbing -----------------------------------------------------------

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, pathname, query) {
  const handler = routes[`${req.method} ${pathname}`];
  if (!handler) return sendJson(res, 404, { error: 'Not found.' });
  const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readBody(req);
  const result = handler(req, res, body, currentPlayer(req, res), query);
  const status = result && result.__status ? result.__status : 200;
  if (result && result.__status) delete result.__status;
  sendJson(res, status, result);
}

module.exports = { handleApi };
