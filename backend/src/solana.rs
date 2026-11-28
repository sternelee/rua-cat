//! Minimal Solana helpers for wallet linking: base58 decoding and ed25519
//! signature verification (wallets sign a nonce message to prove ownership).

use ed25519_dalek::{Signature, Verifier, VerifyingKey};

const B58_ALPHABET: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/// Decode a base58 string. Leading `'1'` characters become leading zero bytes,
/// exactly like the Node reference.
pub fn b58decode(value: &str) -> Option<Vec<u8>> {
    // Little-endian magnitude, grown on demand — a Solana address is 32 bytes,
    // so this stays tiny and avoids a bigint dependency.
    let mut magnitude: Vec<u8> = Vec::new();

    for ch in value.chars() {
        let digit = B58_ALPHABET.iter().position(|&c| c == ch as u8)?;
        let mut carry = digit as u32;
        for byte in magnitude.iter_mut() {
            let product = (*byte as u32) * 58 + carry;
            *byte = (product & 0xff) as u8;
            carry = product >> 8;
        }
        while carry > 0 {
            magnitude.push((carry & 0xff) as u8);
            carry >>= 8;
        }
    }

    let pad = value.chars().take_while(|&c| c == '1').count();
    let mut out = vec![0u8; pad];
    out.extend(magnitude.iter().rev());
    Some(out)
}

/// Verify that `signature` (64 bytes) is a valid ed25519 signature of
/// `message` by the owner of `address` (a base58 Solana public key).
pub fn verify_wallet_signature(address: &str, message: &str, signature: &[u8]) -> bool {
    let Some(raw) = b58decode(address) else {
        return false;
    };
    if raw.len() != 32 || signature.len() != 64 {
        return false;
    }
    let Ok(key_bytes) = raw.as_slice().try_into() else {
        return false;
    };
    let Ok(key) = VerifyingKey::from_bytes(key_bytes) else {
        return false;
    };
    let Ok(sig) = Signature::from_slice(signature) else {
        return false;
    };
    key.verify(message.as_bytes(), &sig).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    /// base58-encode a byte string (test-only helper).
    fn b58encode(bytes: &[u8]) -> String {
        let mut digits: Vec<u8> = Vec::new();
        for &byte in bytes {
            let mut carry = byte as u32;
            for digit in digits.iter_mut() {
                let product = (*digit as u32) * 256 + carry;
                *digit = (product % 58) as u8;
                carry = product / 58;
            }
            while carry > 0 {
                digits.push((carry % 58) as u8);
                carry /= 58;
            }
        }
        let pad = bytes.iter().take_while(|&&b| b == 0).count();
        let mut out = "1".repeat(pad);
        out.extend(
            digits
                .iter()
                .rev()
                .map(|d| B58_ALPHABET[*d as usize] as char),
        );
        out
    }

    #[test]
    fn base58_round_trips() {
        for case in [
            vec![0u8; 32],
            vec![1u8; 32],
            vec![0, 0, 1, 2, 3],
            (0u8..32).collect::<Vec<_>>(),
        ] {
            let encoded = b58encode(&case);
            assert_eq!(b58decode(&encoded).as_deref(), Some(case.as_slice()));
        }
    }

    #[test]
    fn base58_rejects_unknown_characters() {
        assert!(b58decode("0OIl").is_none());
        assert!(b58decode("").unwrap().is_empty());
    }

    #[test]
    fn leading_ones_become_leading_zeroes() {
        // '1' is the zero digit in base58.
        assert_eq!(b58decode("111").unwrap(), vec![0, 0, 0]);
    }

    #[test]
    fn verifies_a_real_signature() {
        let signing = SigningKey::from_bytes(&[7u8; 32]);
        let address = b58encode(signing.verifying_key().as_bytes());
        let message = "Sweet Potato Cat\nNonce: abc";
        let signature = signing.sign(message.as_bytes());

        assert!(verify_wallet_signature(
            &address,
            message,
            &signature.to_bytes()
        ));
        assert!(!verify_wallet_signature(
            &address,
            "tampered",
            &signature.to_bytes()
        ));
    }

    #[test]
    fn rejects_malformed_input() {
        assert!(!verify_wallet_signature("not-base58!", "m", &[0u8; 64]));
        assert!(!verify_wallet_signature(
            &b58encode(&[1u8; 32]),
            "m",
            &[0u8; 63]
        ));
    }
}
