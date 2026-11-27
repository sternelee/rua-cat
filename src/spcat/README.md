# Sweet Potato Cat 🍠🐱

> 本目录（`src/spcat/`）是 spcat.xyz 复刻项目的网页版 + 后端，整体从独立的 `spcat` 仓库迁入本仓库。
> 小程序版在 `mapp/`（页面 `mapp/src/pages/spcat`，业务代码 `mapp/src/spcat`），默认连本服务。


Full-stack replica of [spcat.xyz](https://spcat.xyz/) — feed da cat some sweet potato!

The frontend is a hand-written, dependency-free ES-module port of the live site
(3D WebGL fur-shaded cat, WebAudio purrs/munching, hand petting, backgrounds,
day/night mode) — no build step, no framework, no CDN needed. The backend is a
zero-dependency Node.js re-implementation of the site's private API — with one
deliberate change: **no login wall**, anyone can feed the cat as a guest.

## Run

在**仓库根目录**运行（`package.json` 在那里）：

```sh
npm start             # node src/spcat/server.js → http://localhost:3000
PORT=8080 npm start
```

No dependencies to install — Node 18+ only.

```sh
npm run test:spcat    # API smoke test (scratch port + throwaway data dir)
```

## Project layout

（下面路径均相对于本目录 `src/spcat/`）

```
server.js              entry point: HTTP wiring, lifecycle
server/
  config.js            env-driven configuration and game rules
  store.js             JSON persistence (<repo>/data/db.json), event log, pruning
  players.js           player domain: guests, daily reset, leaderboard
  auth.js              scrypt passwords, spc_sid cookie sessions
  solana.js            base58 + ed25519 wallet signature verification
  api.js               /api/* route handlers
  static.js            static file serving with cache headers
public/                frontend (plain ES modules, no build step)
  index.html           loads /js/main.js as a module
  css/app.css
  js/
    main.js            app state, stage interaction, toolbar, polling
    api.js             fetch wrapper + endpoint table
    audio.js           WebAudio pop / meow / purr / munch
    wallet.js          Phantom / OKX connect + sign
    dom.js, phrases.js UI helpers, cat vocabulary
    cat/
      engine.js        WebGL fur-shell renderer + animation loop
      shaders.js       GLSL sources
      spring.js        spring/damp animation math
    ui/
      sheets.js        auth, wallet, buy, account, help, background, leaderboard
      hand.js          pointer hand with 25 cross-faded frames
      splash.js        confetti canvas
test/
  smoke-test.js        full API contract test (npm run test:spcat)
<repo>/data/           runtime state, git-ignored
```

Dependency direction is one-way: `config → store → players → auth → api → server`.

The sibling directories under `<repo>/src/` (`main.js`, `cats/`, `hands/`, …) belong to the
other web app in this repo (the cat petting simulator served by `<repo>/index.html`);
this server only serves `src/spcat/public/`.

## Features

- **Pet the cat** — free for everyone, with purring and combing physics
- **Feed without an account** — every visitor gets a session-bound guest player
  with the same daily quota as registered users; guests stay off the leaderboard
- **Accounts** — register / log in (username or email), scrypt-hashed passwords,
  30-day `spc_sid` session cookie; **registering claims your guest progress**
  (feeds, stock, remaining free quota)
- **Feeding** — 6 free potatoes per day with no cooldown between them (the
  live site's 30-minute wait is disabled; set `SPCAT_FREE_EVERY_MS=1800000`
  to restore it), daily reset at midnight UTC+7 (same as the live site)
- **Leaderboard & live events** — `/api/stats` polling with `since` seq,
  feed/join events with `mine` flags
- **Solana wallet linking** — Phantom / OKX, verified server-side with real
  ed25519 signature checks (no dependencies)
- **Daily check-in** — wallet-holding rewards ($SPCat) respond exactly like the
  live site does for non-holders (`usd: 0`)
- **Buy potatoes** — UI flow included; gated by `tokenReady` like the live site

## Frontend

The original site ships a minified Next.js/React bundle. Here the frontend is a
vanilla ES-module port with the same behaviour, DOM and CSS, so there is nothing
to compile and every file is readable:

- `js/cat/engine.js` — the WebGL engine: mesh loading (`cat.bin`), fur shells,
  comb field, whisker ribbons, crumb particles, adaptive quality
- `js/main.js` — state and interaction: basket drag-and-drop feeding, petting,
  stealing the potato, toasts, event stream from `/api/stats`
- `js/ui/sheets.js` — all panels as small factory functions returning DOM nodes
- Assets (`cat/`, `props/`, `bg/`, `icon.svg`) are the original files

Guests see the "Log in" toolbar button (auth sheet) instead of the account
panel, so they can register and claim their progress.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `SPCAT_DATA_DIR` | `./data` | Where `db.json` lives (tests use a temp dir) |
| `SPCAT_FREE_EVERY_MS` | `0` | Cooldown between free potatoes (0 = none; live site used `1800000`) |
| `SPCAT_TOKEN_READY` | off | Set to `1` to mark the $SPCat token as launched |
| `SPCAT_MINT` | — | $SPCat mint address reported in `/api/me` rules |
| `SPCAT_TZ_OFFSET_MIN` | `420` | Day-reset timezone (minutes east of UTC) |

Note: actually *paying* with $SPCat (`/api/buy/quote` → signed Solana transaction)
requires the real token and treasury, which are not public. The endpoints are
implemented and gated behind `tokenReady`, exactly like the live site's
"not open yet" state.

## API

```
GET    /api/me             → { me, now, rules }      (auto-creates a guest)
GET    /js/*, /css/*, /cat/*, /props/*, /bg/*        (static frontend)
POST   /api/auth/register  → { id, name }            (claims guest progress)
POST   /api/auth/login     → { id, name }
POST   /api/auth/logout    → { ok: true }
POST   /api/visit          → { ok: true }
GET    /api/stats?since=N  → { totals…, leaderboard, me, events, seq }
POST   /api/feed           → { feeds, kind, me }     (guests welcome)
GET    /api/wallet         → { message }             (signing nonce)
POST   /api/wallet         → { me }                  (link, verifies signature)
DELETE /api/wallet         → { me }                  (unlink)
POST   /api/checkin        → { me, usd, readyAt }
POST   /api/buy/quote      → gated by tokenReady
POST   /api/buy/confirm    → gated by tokenReady
```

State is stored in `data/db.json` (created on first run, git-ignored).
