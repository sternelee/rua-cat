'use strict';
/*
 * Sweet Potato Cat — replica server (entry point).
 *
 * Zero-dependency Node server:
 *   - serves the mirrored static frontend from public/  (server/static.js)
 *   - implements the full /api/* contract               (server/api.js)
 *   - persists state to data/db.json                    (server/store.js)
 *
 * Module map:
 *   server/config.js   env-driven configuration and game rules
 *   server/store.js    JSON persistence, event log, pruning
 *   server/players.js  player domain (guests, daily reset, leaderboard)
 *   server/auth.js     passwords, cookies, sessions
 *   server/solana.js   base58 + ed25519 wallet signature verification
 *   server/api.js      /api/* route handlers
 *   server/static.js   static file serving
 */
const http = require('http');
const { PORT } = require('./server/config');
const store = require('./server/store');
const { handleApi } = require('./server/api');
const { serveStatic } = require('./server/static');

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const pathname = u.pathname;
  try {
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname, u.searchParams);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
    } else {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed.' }));
    }
  } catch (e) {
    console.error(e);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Something went wrong.' }));
    }
  }
});

store.load();
store.prune();

server.listen(PORT, () => {
  console.log(`🍠 Sweet Potato Cat replica running at http://localhost:${PORT}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    store.flush();
    process.exit(0);
  });
}
