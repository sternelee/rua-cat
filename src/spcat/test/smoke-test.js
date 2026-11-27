'use strict';
/*
 * Smoke test: boots the server on a scratch port with a throwaway data dir
 * and exercises the whole API contract. Exits non-zero on any failure.
 *
 *   npm test
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3939;
const BASE = `http://localhost:${PORT}`;

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${extra ? ` — got: ${JSON.stringify(extra)}` : ''}`);
  }
}

// Minimal cookie-aware client.
function client() {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(BASE + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    return { status: res.status, json };
  };
}

async function main() {
  const guest = client();
  const anon = client();

  console.log('static:');
  const index = await fetch(BASE + '/');
  check('GET / serves the app', index.status === 200 &&
    (await index.text()).includes('Sweet Potato Cat'));
  const entry = await fetch(BASE + '/js/main.js');
  check('GET js entry module', entry.status === 200);
  const engine = await fetch(BASE + '/js/cat/engine.js');
  check('GET cat engine module', engine.status === 200);
  const css = await fetch(BASE + '/css/app.css');
  check('GET stylesheet', css.status === 200);
  const model = await fetch(BASE + '/cat/cat.bin');
  check('GET cat model', model.status === 200);

  console.log('guest flow:');
  let r = await guest('GET', '/api/me');
  check('new visitor gets a guest me', r.json?.me?.guest === true && r.json.me.freeLeft === 6, r.json);
  check('rules payload present', r.json?.rules?.freePerDay === 6 && r.json?.now > 0);

  r = await guest('POST', '/api/feed');
  check('guest can feed', r.json?.kind === 'free' && r.json?.feeds === 1, r.json);
  check('no cooldown after feeding', r.json?.me?.nextFreeAt === null, r.json);
  r = await guest('POST', '/api/feed');
  check('immediate second feed allowed', r.json?.kind === 'free' && r.json?.feeds === 2, r.json);

  r = await guest('GET', '/api/stats?since=0');
  check('guest not on leaderboard', r.json?.leaderboard?.length === 0, r.json);
  check('guest feeds counted in totals', r.json?.totalFeeds === 2, r.json);
  check('feed event recorded', r.json?.events?.some(e => e.type === 'feed' && e.mine), r.json);
  const seq = r.json.seq;

  console.log('registration claims guest progress:');
  r = await guest('POST', '/api/auth/register',
    { username: 'smoke_user', email: 'smoke@example.com', password: 'pass1234' });
  check('register succeeds', r.status === 200 && r.json?.name === 'smoke_user', r.json);
  r = await guest('GET', '/api/me');
  check('registered now (not guest)', r.json?.me?.guest === false, r.json);
  check('free quota carried over', r.json?.me?.freeLeft === 4, r.json);

  r = await guest('GET', `/api/stats?since=${seq}`);
  check('now on leaderboard with me flag', r.json?.leaderboard?.[0]?.name === 'smoke_user' &&
    r.json.leaderboard[0].me === true, r.json);
  check('rank is 1', r.json?.me?.rank === 1, r.json);
  check('join event recorded', r.json?.events?.some(e => e.type === 'join'), r.json);

  console.log('validation:');
  r = await anon('POST', '/api/auth/register',
    { username: 'smoke_user', email: 'a@b.co', password: 'pass1234' });
  check('duplicate username rejected', r.status === 409, r.json);
  r = await anon('POST', '/api/auth/register',
    { username: 'ab', email: 'a@b.co', password: 'pass1234' });
  check('short username rejected', r.status === 400, r.json);
  r = await anon('POST', '/api/auth/register',
    { username: 'validname', email: 'bad', password: 'pass1234' });
  check('bad email rejected', r.status === 400, r.json);
  r = await anon('POST', '/api/auth/register',
    { username: 'validname', email: 'a@b.co', password: '123' });
  check('short password rejected', r.status === 400, r.json);
  r = await anon('POST', '/api/auth/login', { username: 'smoke_user', password: 'wrong-pass' });
  check('wrong password rejected', r.status === 401, r.json);

  console.log('wallet / checkin / buy guards:');
  r = await anon('GET', '/api/wallet');
  check('guest cannot link wallet', r.status === 401, r.json);
  r = await guest('GET', '/api/wallet');
  check('wallet nonce message', typeof r.json?.message === 'string' &&
    r.json.message.includes('smoke_user'), r.json);
  r = await guest('POST', '/api/wallet', { address: 'x'.repeat(32), signature: new Array(64).fill(0) });
  check('bad wallet signature rejected', r.status === 400, r.json);
  r = await guest('POST', '/api/checkin', {});
  check('checkin needs a wallet', r.status === 400, r.json);
  r = await guest('POST', '/api/buy/quote', { count: 5 });
  check('buy gated while token not ready', r.status === 400, r.json);

  console.log('logout:');
  r = await guest('POST', '/api/auth/logout', {});
  check('logout ok', r.json?.ok === true, r.json);
  r = await guest('GET', '/api/me');
  check('back to a fresh guest', r.json?.me?.guest === true && r.json.me.freeLeft === 6, r.json);

  console.log('visit:');
  r = await anon('POST', '/api/visit');
  check('visit ok', r.json?.ok === true, r.json);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

// --- boot the server on a scratch data dir -----------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spcat-test-'));
const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), SPCAT_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'inherit'],
});

(async () => {
  // wait for the server to accept connections
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(BASE + '/api/me');
      break;
    } catch {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  try {
    await main();
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    const exited = new Promise(r => child.once('exit', r));
    child.kill('SIGTERM');
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();
