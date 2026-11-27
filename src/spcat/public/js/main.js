/*
 * Sweet Potato Cat — app entry point (ES modules, no build step).
 * Wires together the cat engine, the hand, the basket drag-and-drop feeding,
 * sounds, sheets and the live stats/event polling.
 */
import { h, icon, iconButton, potatoImg, formatCountdown, ICONS } from './dom.js?v=4';
import { endpoints } from './api.js?v=4';
import * as audio from './audio.js?v=4';
import * as say from './phrases.js?v=4';
import { pick } from './phrases.js?v=4';
import { createCat } from './cat/engine.js?v=4';
import { createSplash } from './ui/splash.js?v=4';
import { createHand } from './ui/hand.js?v=4';
import {
  authSheet, walletPromptSheet, buySheet, accountSheet,
  helpSheet, bgSheet, leaderboardSheet, BACKGROUNDS,
} from './ui/sheets.js?v=5';

const PREFS_KEY = 'sweet-potato-cat:prefs';
const USER_KEY = 'sweet-potato-cat:user';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  me: null,            // /api/me player (guest or registered)
  rules: null,
  ready: false,        // first /api/me finished
  stats: null,
  myFeeds: 0,          // server-confirmed feeds of the current player
  pendingFeeds: 0,     // optimistic feeds not yet confirmed
  mood: 'idle',
  theme: 'light',
  bg: 'sakura',
  muted: true,
  hintDismissed: false,
  sheet: null,         // 'auth' | 'wallet' | 'buy' | 'account' | 'help' | 'bg' | 'board'
};
let clockSkew = 0;     // serverNow - clientNow
let statsSeq = null;   // last seen event seq
let pendingCount = 0;  // feeds in flight
let stealActive = false;
let holdingPotato = false;
let handVisible = false;
let basketHover = false;
let activeDrag = null; // { pointerId, near }
let petCount = 0;
let feedFxCount = 0;
let eatTimer = null;
let currentSheetEl = null;

// ---------------------------------------------------------------------------
// DOM scaffolding
// ---------------------------------------------------------------------------
const splash = createSplash({ variant: 'calm' });

const scene = h('div', { class: 'scene', 'aria-hidden': 'true' },
  h('div', { class: 'fabric' }),
  h('div', { class: 'window' }, h('div', { class: 'curtain' })),
  h('div', { class: 'sunbeams' }),
  h('div', { class: 'cushionEdge' }));

const bubble = h('span', { class: 'bubble' }, say.IDLE[0]);

const cat = createCat({
  onPet(x, y) {
    spawnFx({ kind: 'nom', x: x + (Math.random() - 0.5) * 60, y: y - 40, text: pick(say.PET_FX) }, 900);
    if (petCount++ % 5 === 0) setBubble(pick(say.PET_BUBBLE));
    navigator.vibrate?.(5);
  },
  onSteal(taken) {
    if (taken) positionStolen(lastDown.x, lastDown.y);
    stealActive = taken;
    renderStolen();
    showHand(true);
    setBubble(taken ? pick(say.STEAL_TAKEN) : pick(say.STEAL_GIVEN));
    if (taken) audio.pop();
  },
});

const basket = h('div', { class: 'basket', 'aria-hidden': 'true' },
  h('img', { class: 'basketImg', src: '/props/basket.webp', alt: '', draggable: 'false' }));

const basketInfo = h('div', { class: 'basketInfo noHand' });
const hint = h('p', { class: 'hint', style: { display: 'none' } },
  "grab a potato from the basket 🧺 and bring it to the cat's mouth");
const toasts = h('div', { class: 'toasts', 'aria-live': 'polite' });
const stolenImg = h('img', { class: 'stolenPotato', src: '/props/potato.webp', alt: '', draggable: 'false' });

const stage = h('div', {
  class: 'stage',
  'data-bg': state.bg,
  tabIndex: '0',
  'aria-label': "Hold anywhere to pick up a potato, then bring it to the cat's mouth and let go. Space feeds too.",
}, scene,
  h('div', { class: 'catSpot' }, h('div', { class: 'catBox' }, cat.el, bubble)),
  basket, basketInfo, hint, toasts, stolenImg);

const hand = createHand({ stage });
stage.append(hand.el);

const barHint = h('p', { class: 'barHint' },
  'stroke the cat to pet · hold its potato to take it · feed potatoes from the basket');
const tools = h('div', { class: 'tools' });
const bar = h('div', { class: 'bar' }, barHint, tools);

const app = h('main', { class: 'app' }, splash.el, stage, bar);
const fxHost = h('div', { style: { display: 'contents' } });
app.append(fxHost);

document.getElementById('loading')?.remove();
document.body.append(app);

// ---------------------------------------------------------------------------
// Small render helpers
// ---------------------------------------------------------------------------
function setBubble(text) {
  bubble.textContent = text;
}

function spawnFx(fx, ttl = 900) {
  const el = fx.kind === 'potato'
    ? h('span', {
        class: 'fx fx-potato',
        style: {
          left: `${fx.x}px`,
          top: `${fx.y}px`,
          '--sx': `${(fx.sx ?? fx.x) - fx.x}px`,
          '--sy': `${(fx.sy ?? fx.y) - fx.y}px`,
        },
      }, potatoImg(54))
    : h('span', {
        class: `fx fx-${fx.kind}`,
        style: { left: `${fx.x}px`, top: `${fx.y}px` },
      }, fx.text ?? '');
  fxHost.append(el);
  setTimeout(() => el.remove(), ttl);
}

function addToast(text) {
  const el = h('div', { class: 'toast' }, text);
  toasts.append(el);
  while (toasts.children.length > 3) toasts.firstChild.remove();
  setTimeout(() => el.remove(), 3600);
}

function now() {
  return Date.now() + clockSkew;
}

const canFeedFree = () =>
  !!state.me && state.me.freeLeft > 0 && (state.me.nextFreeAt ?? 0) <= now();
const canFeed = () => !!state.me && (canFeedFree() || state.me.stock > 0);
const nextFreeIn = () =>
  state.me && !canFeed() && state.me.freeLeft > 0 && state.me.nextFreeAt
    ? state.me.nextFreeAt - now()
    : 0;

let basketInfoKey = '';
function renderBasketInfo() {
  const me = state.me;
  const free = me && canFeedFree();
  const wait = me ? nextFreeIn() : 0;
  // Skip the rebuild when nothing visible changed (the 1s ticker calls this).
  const key = JSON.stringify([
    state.ready, !!me, me?.guest, me?.stock, me?.freeLeft, free, wait && formatCountdown(wait),
    state.rules?.freePerDay, state.hintDismissed, holdingPotato,
  ]);
  if (key === basketInfoKey) return;
  basketInfoKey = key;
  basketInfo.replaceChildren();
  if (!state.ready) return;
  if (!me) {
    basketInfo.append(
      h('button', { type: 'button', class: 'buyBtn', onClick: () => openSheet('auth') }, 'Log in to feed'));
    renderHint();
    return;
  }
  basketInfo.append(
    h('span', { class: `basketState ${canFeed() ? 'ready' : ''}` },
      me.stock > 0 ? `🍠 × ${me.stock}`
        : free ? '🍠 ready!'
          : me.freeLeft === 0 ? 'back tomorrow'
            : `next in ${formatCountdown(wait)}`),
    h('span', { class: 'basketFree' }, `free ${me.freeLeft}/${state.rules?.freePerDay ?? 6} today`),
    h('button', { type: 'button', class: 'buyBtn', onClick: () => openSheet('buy') }, 'Buy sweet potato'));
  renderHint();
}

function renderHint() {
  hint.style.display = !state.hintDismissed && state.me && canFeed() && !holdingPotato ? '' : 'none';
}

function renderStolen() {
  stolenImg.classList.toggle('on', stealActive);
  renderHandPose();
  updateStealMeows();
}

function renderHandPose() {
  hand.setPose(holdingPotato ? 'hold' : stealActive ? 'grip' : 'open');
}

function showHand(visible) {
  if (handVisible === visible) return;
  handVisible = visible;
  hand.setVisible(visible);
}

function positionStolen(clientX, clientY) {
  const stageRect = stage.getBoundingClientRect();
  const pot = cat.potato();
  if (!pot) return;
  const size = pot.h;
  stolenImg.style.width = `${size}px`;
  stolenImg.style.height = `${(352 * size) / 526}px`;
  stolenImg.style.transform =
    `translate(${clientX - stageRect.left - size / 2}px, ` +
    `${clientY - stageRect.top - (352 * size) / 526 / 2}px) ` +
    `rotate(${32 - hand.angle}deg)`;
}

// ---------------------------------------------------------------------------
// Feeding
// ---------------------------------------------------------------------------
function setMood(mood) {
  state.mood = mood;
  cat.setMood(mood);
}

function startEating(ms = 750) {
  setMood('eating');
  if (eatTimer) clearTimeout(eatTimer);
  eatTimer = setTimeout(() => setMood('idle'), ms);
}

function feed() {
  if (!state.me || !canFeed()) return;
  pendingCount += 1;
  setTimeout(() => { state.pendingFeeds = pendingCount; }, 520);
  state.hintDismissed = true;
  const free = canFeedFree();
  state.me = free
    ? {
        ...state.me,
        freeLeft: state.me.freeLeft - 1,
        nextFreeAt: state.me.freeLeft > 1 ? now() + (state.rules?.freeEveryMs ?? 18e5) : null,
      }
    : { ...state.me, stock: state.me.stock - 1 };
  renderBasketInfo();
  endpoints.feed().then(async (res) => {
    const data = await res.json().catch(() => ({}));
    pendingCount = Math.max(0, pendingCount - 1);
    state.pendingFeeds = pendingCount;
    if (res.ok) {
      state.myFeeds = data.feeds;
      if (data.me) state.me = data.me;
      if (state.stats) state.stats = { ...state.stats, totalFeeds: state.stats.totalFeeds + 1 };
    } else {
      refreshMe();
    }
    renderBasketInfo();
  }).catch(() => {
    pendingCount = Math.max(0, pendingCount - 1);
    state.pendingFeeds = pendingCount;
    refreshMe();
  });

  const m = cat.mouth();
  startEating();
  setBubble(pick(say.EATING));
  audio.munch();
  navigator.vibrate?.(12);
  if (m) {
    feedFxCount += 1;
    if (feedFxCount % 10 === 0) splash.mega(m.x, m.y);
    else splash.burst(m.x, m.y, 1);
    spawnFx({ kind: 'nom', x: m.x + 56, y: m.y - 36, text: pick(say.NOM) }, 900);
  }
}

// ---------------------------------------------------------------------------
// Stage pointer interaction
// ---------------------------------------------------------------------------
const lastDown = { x: 0, y: 0 };

const overUi = (target) =>
  target instanceof Element && !!target.closest('button, a, input, .noHand');

const overBasket = (x, y) => {
  const rect = basket.getBoundingClientRect();
  return !!rect && x > rect.left - 18 && x < rect.right + 18 && y > rect.top - 36 && y < rect.bottom + 18;
};

stage.addEventListener('pointermove', (e) => {
  if (overUi(e.target) && !activeDrag) {
    if (handVisible) showHand(false);
    return;
  }
  if (e.pointerType === 'mouse' || handVisible) showHand(true);
  hand.move(e.clientX, e.clientY);
  if (stealActive) positionStolen(e.clientX, e.clientY);
  const hot = !activeDrag && overBasket(e.clientX, e.clientY);
  if (hot !== basketHover) {
    basketHover = hot;
    basket.classList.toggle('hot', hot);
  }
  if (!activeDrag) return;
  const m = cat.mouth();
  const near = !!m && Math.hypot(e.clientX - m.x, e.clientY - m.y) < 2.3 * m.r;
  if (near !== activeDrag.near) {
    activeDrag.near = near;
    if (eatTimer) clearTimeout(eatTimer);
    setMood(near ? 'wide' : 'idle');
    if (near) setBubble(pick(say.WIDE));
  }
});

stage.addEventListener('pointerdown', (e) => {
  lastDown.x = e.clientX;
  lastDown.y = e.clientY;
  if (activeDrag || overUi(e.target)) return;
  e.preventDefault();
  if (e.pointerType !== 'mouse') {
    showHand(true);
    hand.move(e.clientX, e.clientY);
  }
  if (!overBasket(e.clientX, e.clientY)) {
    if (cat.hit(e.clientX, e.clientY)) {
      setBubble(pick(say.PET_BUBBLE));
    } else {
      setBubble(pick(['the basket! 🧺', 'potato is in the basket…']));
      if (e.pointerType !== 'mouse') setTimeout(() => showHand(false), 350);
    }
    return;
  }
  if (!state.me) {
    setBubble('log in to feed me? 🥺');
    openSheet('auth');
    if (e.pointerType !== 'mouse') setTimeout(() => showHand(false), 350);
    return;
  }
  if (!canFeed()) {
    setBubble(
      state.me && state.me.freeLeft === 0
        ? 'no more today… zzz'
        : nextFreeIn()
          ? `next potato in ${formatCountdown(nextFreeIn())}…`
          : 'the basket is empty…');
    addToast(
      state.me && state.me.freeLeft === 0
        ? 'No free potatoes left today. Buy more, or come back tomorrow.'
        : `The next free potato is ready in ${formatCountdown(nextFreeIn())}. Buy more to feed now.`);
    if (e.pointerType !== 'mouse') setTimeout(() => showHand(false), 350);
    return;
  }
  basketHover = false;
  basket.classList.remove('hot');
  stage.setPointerCapture?.(e.pointerId);
  activeDrag = { pointerId: e.pointerId, near: false };
  showHand(true);
  holdingPotato = true;
  stage.classList.add('isHolding');
  cat.setHolding(true);
  renderHandPose();
  renderHint();
  hand.move(e.clientX, e.clientY);
  audio.pop();
});

function endDrag(e) {
  const drag = activeDrag;
  if (!drag || e.pointerId !== drag.pointerId) return;
  activeDrag = null;
  holdingPotato = false;
  stage.classList.remove('isHolding');
  cat.setHolding(false);
  renderHandPose();
  renderHint();
  const m = cat.mouth();
  if (e.type === 'pointerup' && m && Math.hypot(e.clientX - m.x, e.clientY - m.y) < 1.35 * m.r) {
    feed();
  } else {
    if (state.mood !== 'eating') setMood('idle');
    const rect = basket.getBoundingClientRect();
    if (rect) {
      spawnFx({
        kind: 'potato',
        x: rect.left + rect.width / 2,
        y: rect.top + 0.3 * rect.height,
        sx: e.clientX,
        sy: e.clientY,
      }, 560);
    }
  }
  if (e.pointerType !== 'mouse') showHand(false);
}
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse' && !activeDrag) showHand(false);
});
stage.addEventListener('keydown', (e) => {
  if ((e.key === ' ' || e.key === 'Enter') && e.target === stage) {
    e.preventDefault();
    if (state.me) feed();
    else openSheet('auth');
  }
});

// The cat cries (meows) while its potato is taken.
let stealMeowTimer = null;
let stealMeowInterval = null;
function updateStealMeows() {
  if (stealActive && !stealMeowInterval) {
    stealMeowTimer = setTimeout(audio.meowTwice, 180);
    stealMeowInterval = setInterval(audio.meowTwice, 2600);
  } else if (!stealActive && stealMeowInterval) {
    clearTimeout(stealMeowTimer);
    clearInterval(stealMeowInterval);
    stealMeowTimer = stealMeowInterval = null;
  }
}

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------
function renderTools() {
  const me = state.me;
  const themeBtn = iconButton(
    state.theme === 'dark' ? ICONS.sun : ICONS.moon,
    state.theme === 'dark' ? 'Switch to day' : 'Switch to night',
    () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = state.theme;
      savePrefs({ theme: state.theme });
      renderTools();
    });
  const bgBtn = iconButton(ICONS.image, 'Change background', () => openSheet('bg'));
  const accountBtn = me && !me.guest
    ? h('button', { class: 'pillBtn', onClick: () => openSheet('account'), 'aria-label': 'Account' },
        icon(ICONS.account, ''), h('span', {}, me.name))
    : state.ready
      ? h('button', { class: 'pillBtn', onClick: () => openSheet('auth'), 'aria-label': 'Log in' },
          icon(ICONS.account, ''), h('span', {}, 'Log in'))
      : null;
  const boardBtn = h('button', { class: 'pillBtn mini', onClick: () => openSheet('board'), 'aria-label': 'Leaderboard' },
    icon(ICONS.trophy, ''), h('span', {}, 'Top'));
  const soundBtn = iconButton(
    state.muted ? ICONS.soundOff : ICONS.soundOn,
    state.muted ? 'Turn sound on' : 'Mute',
    () => {
      state.muted = audio.setMuted(!state.muted);
      renderTools();
    });
  const fsBtn = iconButton(ICONS.fullscreen, 'Fullscreen', () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });
  const helpBtn = h('button', { class: 'pillBtn mini', onClick: () => openSheet('help'), 'aria-label': 'Help' },
    icon(ICONS.help, ''), h('span', {}, 'Help'));
  tools.replaceChildren(themeBtn, bgBtn, accountBtn, boardBtn, soundBtn, fsBtn, helpBtn);
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------
function closeSheet() {
  currentSheetEl?._destroy?.();
  currentSheetEl?.remove();
  currentSheetEl = null;
  state.sheet = null;
}

function openSheet(name) {
  closeSheet();
  state.sheet = name;
  const close = () => closeSheet();
  let el = null;
  if (name === 'auth') {
    el = authSheet({
      claim: null,
      onDone: onAuthDone,
      onClose: close,
    });
  } else if (name === 'wallet' && state.me && state.rules) {
    el = walletPromptSheet({
      rules: state.rules,
      onLinked: (me) => { state.me = me; renderAll(); close(); },
      onSkip: close,
    });
  } else if (name === 'buy' && state.me && state.rules) {
    el = buySheet({ me: state.me, rules: state.rules, onMe: (me) => { state.me = me; renderBasketInfo(); renderTools(); }, onClose: close });
  } else if (name === 'account' && state.me && state.rules) {
    el = accountSheet({
      me: state.me,
      rules: state.rules,
      now,
      onMe: (me) => { state.me = me; renderBasketInfo(); renderTools(); },
      onLogout: () => {
        state.me = null;
        state.myFeeds = 0;
        refreshMe();
        close();
      },
      onClose: close,
    });
  } else if (name === 'help') {
    el = helpSheet({ rules: state.rules, onClose: close });
  } else if (name === 'bg') {
    el = bgSheet({
      value: state.bg,
      onPick: (bg) => {
        state.bg = bg;
        stage.dataset.bg = bg;
        savePrefs({ bg });
      },
      onClose: close,
    });
  } else if (name === 'board') {
    el = leaderboardSheet({
      stats: state.stats,
      me: state.me,
      rules: state.rules,
      myFeeds: state.myFeeds + state.pendingFeeds,
      onClose: close,
    });
  }
  if (el) {
    currentSheetEl = el;
    app.append(el);
  }
}

async function onAuthDone(registered) {
  try { localStorage.removeItem(USER_KEY); } catch {}
  const me = await refreshMe();
  statsSeq = null;
  if (registered && me && !me.wallet) openSheet('wallet');
  else closeSheet();
}

// ---------------------------------------------------------------------------
// Server sync
// ---------------------------------------------------------------------------
async function refreshMe() {
  try {
    const data = await endpoints.me();
    clockSkew = data.now - Date.now();
    state.rules = data.rules;
    state.me = data.me;
    renderBasketInfo();
    renderTools();
    return data.me;
  } catch {
    return null;
  }
}

async function pollStats() {
  if (document.hidden) return;
  try {
    const data = await endpoints.stats(statsSeq);
    state.stats = data;
    if (statsSeq != null) handleEvents(data.events ?? []);
    statsSeq = data.seq;
    if (data.me && pendingCount === 0) state.myFeeds = data.me.feeds;
  } catch {}
}

function handleEvents(events) {
  const counts = new Map();
  let flights = 0;
  for (const ev of events.filter((e) => !e.mine)) {
    if (ev.type === 'join') {
      addToast(`${ev.name} came by to say hi`);
    } else {
      counts.set(ev.name, (counts.get(ev.name) ?? 0) + (ev.count ?? 1));
      for (let i = 0; i < Math.min(ev.count ?? 1, 2) && flights < 4; i++) {
        schedulePotatoFlight(320 * flights++);
      }
    }
  }
  counts.forEach((count, name) =>
    addToast(`${name} shared ${count} potato${count > 1 ? 'es' : ''}`));
}

// A potato flies in from the side of the stage when someone else feeds.
function schedulePotatoFlight(delay) {
  setTimeout(() => {
    const m = cat.mouth();
    const rect = stage.getBoundingClientRect();
    if (!m || !rect) return;
    const fromLeft = 0.5 > Math.random();
    spawnFx({
      kind: 'potato',
      x: m.x,
      y: m.y,
      sx: fromLeft ? rect.left - 30 : rect.right + 30,
      sy: rect.top + rect.height * (0.3 + 0.4 * Math.random()),
    }, 560);
    setTimeout(() => {
      if (!activeDrag) startEating(550);
      splash.burst(m.x, m.y, 0.5);
    }, 520);
  }, delay);
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------
function savePrefs(patch) {
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, ...patch }));
  } catch {}
}

function loadPrefs() {
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    if (prefs.theme === 'dark' || prefs.theme === 'light') state.theme = prefs.theme;
    else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) state.theme = 'dark';
    if (BACKGROUNDS.some((b) => b.id === prefs.bg)) state.bg = prefs.bg;
  } catch {}
}

// ---------------------------------------------------------------------------
// Boot + timers
// ---------------------------------------------------------------------------
loadPrefs();
document.documentElement.dataset.theme = state.theme;
stage.dataset.bg = state.bg;
renderTools();

refreshMe().then(() => {
  state.ready = true;
  renderBasketInfo();
  renderTools();
});

if (!sessionStorage.getItem('visited')) {
  sessionStorage.setItem('visited', '1');
  endpoints.visit();
}

// Idle bubble chatter.
setInterval(() => {
  if (state.mood === 'idle') setBubble(pick(say.IDLE));
}, 4200);

// 1s ticker: countdown displays + daily reset refetch.
setInterval(() => {
  if (state.me && now() >= state.me.dayResetAt) refreshMe();
  if (!currentSheetEl) renderBasketInfo();
}, 1000);

// Live stats polling.
pollStats();
setInterval(pollStats, 4000);
