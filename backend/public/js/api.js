/*
 * API client: a thin fetch wrapper matching the original `L` helper.
 * Throws Error(serverMessage) on non-2xx responses.
 */

export async function api(path, opts) {
  const res = await fetch(path, {
    ...opts,
    ...(opts?.json !== undefined
      ? {
          method: opts.method ?? 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts.json),
        }
      : {}),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? 'Something went wrong.');
  return data;
}

/** Error text for sheet messages; wallet rejections get a friendly line. */
export function errText(e) {
  if (e instanceof Error) {
    return /reject|denied|cancel/i.test(e.message)
      ? 'Cancelled in the wallet.'
      : e.message;
  }
  return 'Something went wrong.';
}

export const endpoints = {
  me: () => api('/api/me'),
  register: (json) => api('/api/auth/register', { json }),
  login: (json) => api('/api/auth/login', { json }),
  logout: () => api('/api/auth/logout', { json: {} }),
  visit: () => fetch('/api/visit', { method: 'POST' }).catch(() => {}),
  stats: (since) => api(`/api/stats?${since != null ? `since=${since}` : ''}`),
  feed: () => fetch('/api/feed', { method: 'POST' }),
  walletNonce: () => api('/api/wallet'),
  linkWallet: (json) => api('/api/wallet', { json }),
  unlinkWallet: () => api('/api/wallet', { method: 'DELETE' }),
  checkin: () => api('/api/checkin', { json: {} }),
  buyQuote: (count) => api('/api/buy/quote', { json: { count } }),
  buyConfirm: (signature) => api('/api/buy/confirm', { json: { signature } }),
};
