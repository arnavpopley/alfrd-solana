import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  base58Decode,
  base58Encode,
  challengeMessage,
  verifySignedMessage,
} from '../../src/solana/message.ts';

const buyer = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const probe = '1'.repeat(64);

test('base58 round-trips keys, including leading zero bytes', () => {
  for (const bytes of [new Uint8Array(32).fill(7), Uint8Array.from([0, 0, 1, 2, 255])])
    assert.deepEqual(base58Decode(base58Encode(bytes)), bytes);
  assert.equal(base58Decode('So11111111111111111111111111111111111111112').length, 32);
});

test('only the wallet key signing this exact challenge verifies', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const wallet = base58Encode(publicKey.export({ format: 'der', type: 'spki' }).subarray(12));
  const message = challengeMessage({ wallet, buyer, probe });
  const sig = base58Encode(sign(null, Buffer.from(message), privateKey));
  assert.equal(verifySignedMessage(wallet, message, sig), true);
  assert.equal(verifySignedMessage(wallet, message + ' ', sig), false);
  assert.equal(verifySignedMessage(buyer, message, sig), false);
  assert.throws(() => verifySignedMessage(wallet, message, 'not-base58!'));
});
