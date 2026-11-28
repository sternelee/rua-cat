/*
 * Solana wallet helpers (Phantom / OKX): provider discovery, connect,
 * signMessage for account linking, and signAndSendTransaction for buying.
 */

export const WALLETS = [
  { kind: 'okx', name: 'OKX Wallet', install: 'https://www.okx.com/web3' },
  { kind: 'phantom', name: 'Phantom', install: 'https://phantom.app/download' },
];

export const WALLET_PREF_KEY = 'sweet-potato-cat:wallet';

export function getProvider(kind) {
  return kind === 'okx'
    ? (window.okxwallet?.solana ?? null)
    : (window.phantom?.solana ?? (window.solana?.isPhantom ? window.solana : null));
}

export class WalletError extends Error {}

export async function connect(kind) {
  const provider = getProvider(kind);
  if (!provider) {
    throw new WalletError(
      `${WALLETS.find((w) => w.kind === kind).name} was not found. ` +
      'Install it, or open this page inside the wallet app\'s browser.',
    );
  }
  const res = await provider.connect();
  const address = (res && res.publicKey ? res.publicKey : provider.publicKey)?.toString();
  if (!address) throw new WalletError('The wallet did not share an address.');
  return { provider, address };
}

/** Sign a message; returns { address, signature: number[] } for the API. */
export async function signMessage(kind, message) {
  const { provider, address } = await connect(kind);
  const { signature } = await provider.signMessage(new TextEncoder().encode(message), 'utf8');
  return { address, signature: Array.from(signature) };
}

/**
 * Sign and send a base64-encoded transaction, returns the signature.
 * @solana/web3.js is loaded from a CDN on demand — this path is only
 * reachable when the server has a real $SPCat token configured.
 */
export async function signAndSendTransaction(kind, expectedAddress, base64Tx) {
  const { provider, address } = await connect(kind);
  if (address !== expectedAddress) {
    throw new WalletError(
      `Your wallet app is on a different address. Switch to ${shortAddress(expectedAddress)} and try again.`,
    );
  }
  const { Transaction } = await import('https://esm.sh/@solana/web3.js@1.98.0');
  const bytes = Uint8Array.from(atob(base64Tx), (c) => c.charCodeAt(0));
  const tx = Transaction.from(bytes);
  const { signature } = await provider.signAndSendTransaction(tx);
  return signature;
}

export const shortAddress = (addr) => `${addr.slice(0, 4)}…${addr.slice(-4)}`;
