/*
 * All the bottom-sheet panels. Each factory returns a .sheetBackdrop element
 * to mount; sheets with timers/listeners expose el._destroy() which the
 * caller must invoke when unmounting.
 */
import { h, icon, closeButton, potatoImg, compactNumber, formatCountdown, ICONS } from '../dom.js?v=4';
import { endpoints, errText } from '../api.js?v=4';
import { WALLETS, WALLET_PREF_KEY, getProvider, signMessage, signAndSendTransaction, shortAddress } from '../wallet.js?v=4';

function sheet({ label, className = 'sheet panel', onBackdrop, children }) {
  const aside = h('aside', {
    class: className,
    'aria-label': label,
    onClick: (e) => e.stopPropagation(),
  }, children);
  const backdrop = h('div', { class: 'sheetBackdrop', onClick: onBackdrop }, aside);
  return backdrop;
}

function header(title, onClose) {
  return h('header', {}, h('h2', {}, title), closeButton(onClose));
}

// --- sign up / log in ---------------------------------------------------------

export function authSheet({ claim, onDone, onClose }) {
  let mode = 'register';
  let busy = false;

  const error = h('p', { class: 'err', style: { display: 'none' } });
  const nameInput = h('input', { autofocus: true, required: true, maxlength: '20', autocomplete: 'username', placeholder: 'Username' });
  const emailInput = h('input', { required: true, type: 'email', maxlength: '254', autocomplete: 'email', placeholder: 'Email' });
  const passInput = h('input', { required: true, type: 'password', minlength: '8', maxlength: '200', autocomplete: 'new-password', placeholder: 'Password (8+ characters)' });
  const title = h('h2', {}, 'Hello there');
  const lead = h('p', {}, 'Petting is free. To feed the cat and join the leaderboard, make an account.');
  const submit = h('button', { type: 'submit', class: 'primary' }, 'Create account');

  const tabRegister = h('button', { type: 'button', role: 'tab', 'aria-selected': 'true', class: 'on' }, 'Sign up');
  const tabLogin = h('button', { type: 'button', role: 'tab', 'aria-selected': 'false' }, 'Log in');

  function setMode(next) {
    mode = next;
    error.style.display = 'none';
    const register = mode === 'register';
    tabRegister.classList.toggle('on', register);
    tabRegister.setAttribute('aria-selected', String(register));
    tabLogin.classList.toggle('on', !register);
    tabLogin.setAttribute('aria-selected', String(!register));
    title.textContent = register ? 'Hello there' : 'Welcome back';
    lead.textContent = register
      ? 'Petting is free. To feed the cat and join the leaderboard, make an account.'
      : 'The cat remembers you.';
    nameInput.maxLength = register ? 20 : 254;
    nameInput.placeholder = register ? 'Username' : 'Username or email';
    emailInput.style.display = register ? '' : 'none';
    emailInput.required = register;
    passInput.minLength = register ? 8 : 1;
    passInput.autocomplete = register ? 'new-password' : 'current-password';
    passInput.placeholder = register ? 'Password (8+ characters)' : 'Password';
    submit.textContent = register ? 'Create account' : 'Log in';
  }
  tabRegister.addEventListener('click', () => setMode('register'));
  tabLogin.addEventListener('click', () => setMode('login'));

  const form = h('form', {
    class: 'sheet nameCard',
    onClick: (e) => e.stopPropagation(),
    onSubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      error.style.display = 'none';
      submit.disabled = true;
      submit.textContent = 'One moment…';
      try {
        if (mode === 'register') {
          await endpoints.register({
            username: nameInput.value,
            email: emailInput.value,
            password: passInput.value,
            claim,
          });
        } else {
          await endpoints.login({ username: nameInput.value, password: passInput.value });
        }
        onDone(mode === 'register');
        return;
      } catch (err) {
        error.textContent = errText(err);
        error.style.display = '';
      }
      busy = false;
      submit.disabled = false;
      setMode(mode);
    },
  },
    h('div', { class: 'nameClose' }, closeButton(onClose)),
    h('div', { class: 'nameCat' }, h('img', { src: '/cat/still.webp', alt: '' })),
    title,
    lead,
    h('div', { class: 'tabs', role: 'tablist' }, tabRegister, tabLogin),
    nameInput,
    emailInput,
    passInput,
    error,
    submit,
  );
  const backdrop = h('div', { class: 'sheetBackdrop', onClick: () => !busy && onClose() }, form);
  return backdrop;
}

// --- wallet connect buttons (shared) -------------------------------------------

export function walletButtons({ onLinked }) {
  let busyKind = null;
  const error = h('p', { class: 'err', style: { display: 'none' } });
  const missing = h('p', { class: 'note', style: { display: 'none' } });
  const buttons = WALLETS.map((w) =>
    h('button', {
      type: 'button',
      class: `walletBtn ${w.kind}`,
      onClick: async () => {
        if (busyKind) return;
        error.style.display = 'none';
        missing.style.display = 'none';
        if (!getProvider(w.kind)) {
          missing.replaceChildren(
            `${w.name} was not found in this browser. `,
            h('a', { href: w.install, target: '_blank', rel: 'noreferrer' }, 'Install it'),
            ', or open this page inside the wallet app.',
          );
          missing.style.display = '';
          return;
        }
        busyKind = w.kind;
        render();
        try {
          const { message } = await endpoints.walletNonce();
          const signed = await signMessage(w.kind, message);
          const { me } = await endpoints.linkWallet(signed);
          try { localStorage.setItem(WALLET_PREF_KEY, w.kind); } catch {}
          onLinked(me);
        } catch (err) {
          error.textContent = errText(err);
          error.style.display = '';
        }
        busyKind = null;
        render();
      },
    }, h('span', { class: 'dot', 'aria-hidden': 'true' }), `Connect ${w.name}`));

  function render() {
    buttons.forEach((btn, i) => {
      btn.disabled = !!busyKind;
      btn.lastChild.textContent = busyKind === WALLETS[i].kind
        ? 'Check your wallet…'
        : `Connect ${WALLETS[i].name}`;
    });
  }

  return h('div', {}, h('div', { class: 'walletBtns' }, buttons), missing, error);
}

// --- "connect a wallet" prompt after registering --------------------------------

export function walletPromptSheet({ rules, onLinked, onSkip }) {
  return sheet({
    label: 'Connect a wallet',
    onBackdrop: undefined,
    children: [
      header('Connect a wallet', onSkip),
      h('p', { class: 'lead' },
        `Optional. With a wallet you can buy extra potatoes with $SPCat, and get ${rules.holdBonus} potatoes a day for holding $${rules.holdUsd} of it.`),
      walletButtons({ onLinked }),
      h('button', { type: 'button', class: 'ghost', onClick: onSkip }, 'Maybe later'),
    ],
  });
}

// --- buy potatoes -----------------------------------------------------------------

export function buySheet({ me, rules, onMe, onClose }) {
  let count = 10;
  let phase = 'idle'; // idle | quote | sign | confirm | done
  let added = 0;
  const busy = () => phase !== 'idle' && phase !== 'done';

  const error = h('p', { class: 'err', style: { display: 'none' } });
  const body = h('div', { style: { display: 'contents' } });

  async function pay() {
    if (busy() || !me.wallet) return;
    error.style.display = 'none';
    let kind = 'phantom';
    try {
      const saved = localStorage.getItem(WALLET_PREF_KEY);
      if (saved === 'okx' || saved === 'phantom') kind = saved;
      else if (getProvider('okx') && !getProvider('phantom')) kind = 'okx';
    } catch {}
    try {
      phase = 'quote';
      render();
      const quote = await endpoints.buyQuote(count);
      phase = 'sign';
      render();
      const signature = await signAndSendTransaction(kind, me.wallet, quote.transaction);
      phase = 'confirm';
      render();
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const res = await endpoints.buyConfirm(signature);
        if (!res.pending) {
          if (res.me) onMe(res.me);
          added = res.added ?? count;
          phase = 'done';
          render();
          return;
        }
      }
      throw new Error(
        'The payment is taking a long time to confirm. If it went through, the potatoes will be added — contact us with your transaction if they are not.',
      );
    } catch (err) {
      error.textContent = errText(err);
      error.style.display = '';
      phase = 'idle';
      render();
    }
  }

  function render() {
    if (phase === 'done') {
      body.replaceChildren(
        h('p', { class: 'lead big' }, `+${added} potatoes 🍠`),
        h('p', { class: 'lead' }, 'They are in your basket. Feed them whenever you like.'),
        h('button', { type: 'button', class: 'primary', onClick: onClose }, 'Back to the cat'),
      );
      return;
    }
    if (!rules.tokenReady) {
      body.replaceChildren(
        h('p', { class: 'lead' }, 'Buying with $SPCat is not open yet. Come back soon!'),
      );
      return;
    }
    if (!me.wallet) {
      body.replaceChildren(
        h('p', { class: 'lead' }, 'Connect a wallet to pay with $SPCat.'),
        walletButtons({ onLinked: onMe }),
      );
      return;
    }
    const qtyButtons = [5, 10, 25, 50, 100].map((n) =>
      h('button', {
        type: 'button',
        class: count === n ? 'on' : '',
        disabled: busy(),
        onClick: () => { count = n; render(); },
      }, String(n)));
    body.replaceChildren(
      h('p', { class: 'lead' },
        `$${rules.potatoUsd.toFixed(2)} each, paid in $SPCat from ${shortAddress(me.wallet)}. ` +
        'Bought potatoes skip the 30-minute wait and the daily limit.'),
      h('div', { class: 'qty' }, qtyButtons),
      h('p', { class: 'total' }, h('span', {}, `${count} potatoes`), h('b', {}, `$${(count * rules.potatoUsd).toFixed(2)}`)),
      error,
      h('button', { type: 'button', class: 'primary', disabled: busy(), onClick: pay },
        phase === 'quote' ? 'Getting the price…'
          : phase === 'sign' ? 'Approve in your wallet…'
            : phase === 'confirm' ? 'Confirming payment…'
              : 'Pay with $SPCat'),
      h('p', { class: 'note' }, 'The exact $SPCat amount is shown in your wallet before you approve.'),
    );
  }
  render();

  const backdrop = sheet({
    label: 'Buy sweet potatoes',
    onBackdrop: () => !busy() && onClose(),
    children: [header('Buy sweet potatoes', onClose), body],
  });
  return backdrop;
}

// --- account ------------------------------------------------------------------------

export function accountSheet({ me, rules, now, onMe, onLogout, onClose }) {
  let busy = false;
  const ok = h('p', { class: 'ok', style: { display: 'none' } });
  const error = h('p', { class: 'err', style: { display: 'none' } });
  const nextFree = h('b', {});

  function renderNextFree() {
    const wait = me.nextFreeAt && me.nextFreeAt > now() ? me.nextFreeAt - now() : 0;
    nextFree.textContent = me.freeLeft === 0 ? 'tomorrow' : wait ? formatCountdown(wait) : 'ready';
  }
  renderNextFree();
  const timer = setInterval(renderNextFree, 1000);

  async function checkin() {
    if (busy) return;
    busy = true;
    ok.style.display = 'none';
    error.style.display = 'none';
    try {
      const res = await endpoints.checkin();
      onMe(res.me);
      ok.textContent = res.granted
        ? `+${res.granted} potatoes added to your basket 🍠`
        : res.readyAt
          ? `You hold $${res.usd.toFixed(2)} of $SPCat. Keep it until ${new Date(res.readyAt).toLocaleString()} and check in again for ${rules.holdBonus} potatoes.`
          : `Your wallet holds $${res.usd.toFixed(2)} of $SPCat. Hold $${rules.holdUsd} or more for 24 hours to earn ${rules.holdBonus} potatoes a day.`;
      ok.style.display = '';
    } catch (err) {
      error.textContent = errText(err);
      error.style.display = '';
    }
    busy = false;
  }

  async function disconnect() {
    if (busy) return;
    busy = true;
    try {
      onMe((await endpoints.unlinkWallet()).me);
    } catch (err) {
      error.textContent = errText(err);
      error.style.display = '';
    }
    busy = false;
  }

  async function logout() {
    await endpoints.logout().catch(() => {});
    onLogout();
  }

  const walletSection = me.wallet
    ? [
        h('p', { class: 'walletRow' },
          h('code', {}, shortAddress(me.wallet)),
          h('button', { type: 'button', class: 'link', onClick: disconnect }, 'Disconnect')),
        h('button', {
          type: 'button',
          class: 'primary',
          disabled: me.checkedIn || !rules.tokenReady,
          onClick: checkin,
        }, me.checkedIn ? 'Checked in today ✓' : `Daily check-in (+${rules.holdBonus})`),
        h('p', { class: 'note' }, rules.tokenReady
          ? `Hold $${rules.holdUsd} or more of $SPCat for 24 hours, then check in once a day for ${rules.holdBonus} potatoes.`
          : 'Check-in rewards open when $SPCat launches.'),
      ]
    : [
        h('p', { class: 'note' },
          `Connect a wallet to buy potatoes and to earn ${rules.holdBonus} a day for holding $${rules.holdUsd} of $SPCat.`),
        walletButtons({ onLinked: onMe }),
      ];

  const backdrop = sheet({
    label: 'Account',
    onBackdrop: onClose,
    children: [
      header(me.name, onClose),
      h('ul', { class: 'facts' },
        h('li', {}, h('span', {}, 'Free potatoes today'), h('b', {}, `${me.freeLeft} of ${rules.freePerDay} left`)),
        h('li', {}, h('span', {}, 'Next free potato'), nextFree),
        h('li', {}, h('span', {}, 'Potatoes in your basket'), h('b', {}, String(me.stock)))),
      h('h3', {}, 'Wallet'),
      walletSection,
      ok,
      error,
      h('button', { type: 'button', class: 'ghost', onClick: logout }, 'Log out'),
    ],
  });
  backdrop._destroy = () => clearInterval(timer);
  return backdrop;
}

// --- help ----------------------------------------------------------------------------

export function helpSheet({ rules, onClose }) {
  const freePerDay = rules?.freePerDay ?? 6;
  const everyMin = Math.round((rules?.freeEveryMs ?? 18e5) / 6e4);
  const potatoUsd = (rules?.potatoUsd ?? 0.2).toFixed(2);
  const holdUsd = rules?.holdUsd ?? 20;
  const holdBonus = rules?.holdBonus ?? 16;
  const item = (emoji, ...children) => h('li', {}, h('b', {}, emoji), h('span', {}, children));
  return sheet({
    label: 'Help',
    onBackdrop: onClose,
    children: [
      header('How it works', onClose),
      h('ul', { class: 'help' },
        item('🍠', 'Every day you get ', h('strong', {}, `${freePerDay} free sweet potatoes`), everyMin > 0 ? ` for the cat — one every ${everyMin} minutes.` : ' for the cat.'),
        item('💎', 'A wallet that holds more than ', h('strong', {}, `$${holdUsd} of $SPCat for 24 hours`), ' gets ', h('strong', {}, `${holdBonus} sweet potatoes`), ' at the daily check-in.'),
        item('🛒', 'You can buy more sweet potatoes with $SPCat: ', h('strong', {}, `$${potatoUsd} of $SPCat each`), '.'),
        item('🎁', 'Prizes for the top of the leaderboard: ', h('strong', {}, 'merch'), ' — plushies, shirts, caps and mugs printed with Sweet Potato Cat — and ', h('strong', {}, 'USDT'), ' too.')),
      h('p', { class: 'note' },
        'Petting the cat and taking its potato are free and need no account. Feeding needs an account.'),
    ],
  });
}

// --- background picker ------------------------------------------------------------------

export const BACKGROUNDS = [
  { id: 'room', name: 'Sunny room' },
  { id: 'sakura', name: 'Sakura' },
  { id: 'tatami', name: 'Tatami' },
  { id: 'meadow', name: 'Meadow' },
  { id: 'beach', name: 'Beach' },
  { id: 'night', name: 'Starry night' },
];

export function bgSheet({ value, onPick, onClose }) {
  const onKey = (e) => e.key === 'Escape' && onClose();
  window.addEventListener('keydown', onKey);
  const backdrop = sheet({
    label: 'Background',
    onBackdrop: onClose,
    children: [
      header('Background', onClose),
      h('div', { class: 'bgGrid' },
        BACKGROUNDS.map((bg) =>
          h('button', {
            type: 'button',
            class: `bgSwatch ${value === bg.id ? 'on' : ''}`,
            'aria-pressed': String(value === bg.id),
            onClick: () => onPick(bg.id),
          },
            h('span', { class: 'bgPreview', 'data-bg': bg.id, 'aria-hidden': 'true' },
              h('span', { class: 'scene' }, h('span', { class: 'fabric' }))),
            bg.name))),
    ],
  });
  backdrop._destroy = () => window.removeEventListener('keydown', onKey);
  return backdrop;
}

// --- leaderboard ---------------------------------------------------------------------------

export function leaderboardSheet({ stats, me, rules, myFeeds, onClose }) {
  const board = stats?.leaderboard ?? [];
  const rewardRanks = rules?.rewardRanks ?? 30;
  return sheet({
    label: 'Leaderboard',
    className: 'sheet',
    onBackdrop: onClose,
    children: [
      header('Top feeders', onClose),
      h('p', { class: 'meta' },
        `Who fed the cat the most · top 100 of ${compactNumber.format(stats?.totalFeeders ?? 0)} · the top ${rewardRanks} receive a gift 🎁`),
      h('div', { class: 'rowsHead', 'aria-hidden': 'true' },
        h('span', { class: 'rank' }, '#'),
        h('span', { class: 'nm' }, 'Player'),
        h('span', { class: 'sc' }, 'Potatoes')),
      h('ol', { class: 'rows' },
        board.length
          ? board.map((entry, i) =>
              h('li', { class: `${entry.me ? 'me' : ''} ${i < rewardRanks ? 'gift' : ''}` },
                h('span', { class: 'rank' }, String(i + 1)),
                h('span', { class: 'nm' }, entry.name, entry.me ? h('em', {}, ' (you)') : null),
                h('span', { class: 'sc' }, compactNumber.format(entry.feeds), potatoImg(20))))
          : h('li', { class: 'empty' }, 'No one has fed the cat yet.')),
      me && stats?.me && !board.some((e) => e.me)
        ? h('div', { class: 'myRow' },
            h('span', { class: 'rank' }, stats.me.rank ?? '–'),
            h('span', { class: 'nm' }, stats.me.name, h('em', {}, ' (you)')),
            h('span', { class: 'sc' }, compactNumber.format(myFeeds), potatoImg(20)))
        : null,
      h('p', { class: 'meta foot' }, `${compactNumber.format(stats?.totalVisits ?? 0)} visits`),
    ],
  });
}
