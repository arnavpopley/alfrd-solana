import { createPublicKey, verify } from 'node:crypto';
import { address, signature } from '../payments/values.ts';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
// A Solana address is an ed25519 public key; this wraps it in the DER header Node expects.
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');

export function base58Decode(value: string): Uint8Array {
  let n = 0n;
  for (const c of value) {
    const digit = BASE58.indexOf(c);
    if (digit < 0) throw new Error('Invalid base58 character');
    n = n * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of value) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}
export function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

// Binding the message to this attempt's test payment means a signature from an earlier
// attempt, or for another buyer, cannot be replayed.
export function challengeMessage(input: { wallet: string; buyer: string; probe: string }): string {
  return (
    `Alfrd verified payouts: I control wallet ${address(input.wallet)} ` +
    `and received test payment ${signature(input.probe)} from buyer ${address(input.buyer)}.`
  );
}

// The same check a wallet's "Sign message" feature produces: ed25519 over the UTF-8 text.
export function verifySignedMessage(wallet: string, message: string, sig: string): boolean {
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI, base58Decode(address(wallet))]),
    format: 'der',
    type: 'spki',
  });
  const bytes = base58Decode(signature(sig.trim()));
  return verify(null, Buffer.from(message, 'utf8'), key, bytes);
}
