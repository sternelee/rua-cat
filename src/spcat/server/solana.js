'use strict';
/*
 * Minimal Solana helpers for wallet linking: base58 decoding and ed25519
 * signature verification (wallets sign a nonce message to prove ownership).
 */
const crypto = require('crypto');

const B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function b58decode(str) {
  let n = 0n;
  for (const ch of str) {
    const v = B58_ALPHABET.indexOf(ch);
    if (v < 0) return null;
    n = n * 58n + BigInt(v);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const buf = n === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  let pad = 0;
  for (const ch of str) {
    if (ch === '1') pad++;
    else break;
  }
  return Buffer.concat([Buffer.alloc(pad), buf]);
}

// DER prefix for an ed25519 SubjectPublicKeyInfo; the raw 32-byte key follows.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

// Verify that `signature` (64 bytes, as an array of numbers from the wallet)
// is a valid ed25519 signature of `message` by the owner of `address`.
function verifyWalletSignature(address, message, signature) {
  try {
    const rawPub = b58decode(address);
    if (!rawPub || rawPub.length !== 32) return false;
    const key = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawPub]),
      format: 'der',
      type: 'spki',
    });
    const sig = Buffer.from(signature);
    if (sig.length !== 64) return false;
    return crypto.verify(null, Buffer.from(message, 'utf8'), key, sig);
  } catch {
    return false;
  }
}

module.exports = { b58decode, verifyWalletSignature };
