import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USDC_MINT } from '../../src/payments/values.ts';
import { inspectReturn } from '../../src/solana/transactions.ts';
const payee = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const payer = 'Vote111111111111111111111111111111111111111';
const payeeToken = 'So11111111111111111111111111111111111111112';
const payerToken = 'SysvarRent111111111111111111111111111111111';
const stranger = 'Stake11111111111111111111111111111111111111';
const sig = '1'.repeat(64);
const expected = { from: payee, to: payer, amount: '0.01' };

type Balance = { accountIndex: number; owner: string; amount: string; mint?: string };
const balance = (b: Balance) => ({
  accountIndex: b.accountIndex,
  mint: b.mint ?? USDC_MINT,
  owner: b.owner,
  uiTokenAmount: { amount: b.amount, decimals: 6 },
});
function chain(
  over: {
    err?: unknown;
    result?: null;
    signer?: string;
    pre?: Balance[];
    post?: Balance[];
    moved?: string;
    instructions?: unknown[] | null;
  } = {},
) {
  const signer = over.signer ?? payee;
  const keys = [payee, payeeToken, payerToken, stranger];
  const instructions =
    over.instructions === undefined
      ? [
          {
            program: 'spl-token',
            parsed: {
              type: 'transferChecked',
              info: {
                destination: payerToken,
                mint: USDC_MINT,
                tokenAmount: { amount: over.moved ?? '10000', decimals: 6 },
              },
            },
          },
        ]
      : over.instructions;
  const pre = over.pre ?? [
    { accountIndex: 1, owner: payee, amount: '10000' },
    { accountIndex: 2, owner: payer, amount: '5000000' },
  ];
  const post = over.post ?? [
    { accountIndex: 1, owner: payee, amount: '0' },
    { accountIndex: 2, owner: payer, amount: '5010000' },
  ];
  return async () =>
    new Response(
      JSON.stringify({
        id: 1,
        result:
          over.result === null
            ? null
            : {
                transaction: {
                  signatures: [sig],
                  message: {
                    accountKeys: keys.map((pubkey) => ({ pubkey, signer: pubkey === signer })),
                    ...(instructions === null ? {} : { instructions }),
                  },
                },
                meta: {
                  err: over.err ?? null,
                  preTokenBalances: pre.map(balance),
                  postTokenBalances: post.map(balance),
                  innerInstructions: [],
                },
              },
      }),
    );
}
async function codes(over: Parameters<typeof chain>[0]) {
  const r = await inspectReturn(sig, expected, chain(over));
  assert.ok('rejections' in r);
  return { r, codes: r.rejections.map((x) => x.code) };
}

test('a return signed by the payee for the exact amount passes', async () => {
  const { r, codes: c } = await codes({});
  assert.deepEqual(c, []);
  assert.ok('senderSigned' in r && r.matchesExpected && r.senderSigned);
  assert.equal(r.senderNetChange, '-0.010000');
  assert.equal(r.recipientNetCredit, '0.010000');
});
test('the same amount sent by someone else is a wrong sender', async () => {
  const { codes: c } = await codes({
    signer: stranger,
    pre: [
      { accountIndex: 1, owner: stranger, amount: '10000' },
      { accountIndex: 2, owner: payer, amount: '5000000' },
    ],
    post: [
      { accountIndex: 1, owner: stranger, amount: '0' },
      { accountIndex: 2, owner: payer, amount: '5010000' },
    ],
  });
  assert.deepEqual(c, ['wrong_sender']);
});
test('a delegate moving the payee’s funds without their signature is a wrong sender', async () => {
  assert.deepEqual((await codes({ signer: stranger })).codes, ['wrong_sender']);
});
test('a payee who signs but pays from another owner’s account is a wrong sender', async () => {
  const { r, codes: c } = await codes({
    pre: [
      { accountIndex: 1, owner: stranger, amount: '10000' },
      { accountIndex: 2, owner: payer, amount: '5000000' },
    ],
    post: [
      { accountIndex: 1, owner: stranger, amount: '0' },
      { accountIndex: 2, owner: payer, amount: '5010000' },
    ],
  });
  assert.deepEqual(c, ['wrong_sender']);
  assert.ok('rejections' in r && /owned by the expected sender/.test(r.rejections[0]!.reason));
});
test('a short return is a wrong amount, reported once', async () => {
  const { r, codes: c } = await codes({
    moved: '9000',
    post: [
      { accountIndex: 1, owner: payee, amount: '1000' },
      { accountIndex: 2, owner: payer, amount: '5009000' },
    ],
  });
  assert.deepEqual(c, ['wrong_amount', 'not_token_transfer']);
  assert.ok('rejections' in r && /-0\.009000, expected -0\.010000/.test(r.rejections[0]!.reason));
});
test('a return sent to a different wallet is a wrong recipient', async () => {
  const { codes: c } = await codes({
    pre: [{ accountIndex: 1, owner: payee, amount: '10000' }],
    post: [
      { accountIndex: 1, owner: payee, amount: '0' },
      { accountIndex: 2, owner: stranger, amount: '10000' },
    ],
  });
  assert.deepEqual(c, ['wrong_recipient', 'not_token_transfer']);
});
test('a return in another token is a wrong sender, because no USDC left the payee', async () => {
  const { codes: c } = await codes({
    pre: [
      { accountIndex: 1, owner: payee, amount: '10000', mint: stranger },
      { accountIndex: 2, owner: payer, amount: '0', mint: stranger },
    ],
    post: [
      { accountIndex: 1, owner: payee, amount: '0', mint: stranger },
      { accountIndex: 2, owner: payer, amount: '10000', mint: stranger },
    ],
  });
  assert.deepEqual(c, ['wrong_sender', 'wrong_mint', 'not_token_transfer']);
});
test('a failed transaction reports tx_failed and never matches', async () => {
  const { r, codes: c } = await codes({ err: { InstructionError: [0, 'Custom'] } });
  assert.deepEqual(c, ['tx_failed']);
  assert.ok(!r.matchesExpected);
});
test('a transaction that is not finalized yet is neither a pass nor a failure', async () => {
  const r = await inspectReturn(sig, expected, chain({ result: null }));
  assert.equal(r.status, 'not-finalized-or-unavailable');
  assert.ok(!('matchesExpected' in r));
});
test('the sender and the recipient must be different wallets', async () => {
  await assert.rejects(
    inspectReturn(sig, { from: payee, to: payee, amount: '0.01' }, chain({})),
    /must differ/,
  );
});
