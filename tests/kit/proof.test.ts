import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USDC_MINT } from '../../src/payments/values.ts';
import { checkProof } from '../../src/solana/proof.ts';

const buyer = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const supplier = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const stranger = '4Nd1mBQtrMJVYVfKGEzzwr3sCNrXkWgGBxELDCbZNGWR';
const probe = '1'.repeat(64);
const returned = '1'.repeat(63) + '2';

type Leg = { from: string; signer?: string; time: number | null } | null;
function chain(legs: Record<string, Leg>) {
  return async (_url: unknown, init?: { body?: unknown }) => {
    const sig = JSON.parse(String(init?.body)).params[0] as string;
    const leg = legs[sig];
    const to = leg?.from === buyer ? supplier : buyer;
    const balance = (i: number, owner: string, amount: string) => ({
      accountIndex: i,
      mint: USDC_MINT,
      owner,
      uiTokenAmount: { amount, decimals: 6 },
    });
    const result = leg && {
      blockTime: leg.time,
      transaction: {
        signatures: [sig],
        message: {
          accountKeys: [leg.from, to].map((pubkey) => ({
            pubkey,
            signer: pubkey === (leg.signer ?? leg.from),
          })),
        },
      },
      meta: {
        err: null,
        preTokenBalances: [balance(0, leg.from, '10000'), balance(1, to, '0')],
        postTokenBalances: [balance(0, leg.from, '0'), balance(1, to, '10000')],
      },
    };
    return new Response(JSON.stringify({ id: 1, result: result ?? null }));
  };
}
const input = { probe, returned, buyer, supplier };

test('a test payment and a later return signed by the supplier pass', async () => {
  const r = await checkProof(
    input,
    chain({ [probe]: { from: buyer, time: 100 }, [returned]: { from: supplier, time: 108 } }),
  );
  assert.deepEqual(r.problems, []);
  assert.equal(r.pass, true);
  assert.equal(r.secondsBetween, 8);
});
test('a return signed by someone else fails as wrong sender', async () => {
  const r = await checkProof(
    input,
    chain({
      [probe]: { from: buyer, time: 100 },
      [returned]: { from: supplier, signer: stranger, time: 108 },
    }),
  );
  assert.equal(r.pass, false);
  assert.match(r.problems.join(), /Return: .*wrong_sender/);
});
test('a return older than the test payment is a replay', async () => {
  const r = await checkProof(
    input,
    chain({ [probe]: { from: buyer, time: 100 }, [returned]: { from: supplier, time: 50 } }),
  );
  assert.match(r.problems.join(), /replayed/);
});
test('the two signatures swapped do not pass', async () => {
  const r = await checkProof(
    { ...input, probe: returned, returned: probe },
    chain({ [probe]: { from: buyer, time: 100 }, [returned]: { from: supplier, time: 108 } }),
  );
  assert.equal(r.pass, false);
});
test('an unfinalised leg is reported, never passed', async () => {
  const r = await checkProof(
    input,
    chain({ [probe]: { from: buyer, time: 100 }, [returned]: null }),
  );
  assert.equal(r.pass, false);
  assert.match(r.problems.join(), /not finalised/);
});

test('a rate-limited RPC answer is retried, then read', async () => {
  const { rpcPost } = await import('../../src/solana/rpc.ts');
  let calls = 0;
  const flaky = async () =>
    ++calls < 3 ? new Response('slow down', { status: 429 }) : new Response('{}');
  const r = await rpcPost(flaky, {}, 1);
  assert.equal(r.status, 200);
  assert.equal(calls, 3);
  let always = 0;
  const down = async () => (always++, new Response('down', { status: 503 }));
  assert.equal((await rpcPost(down, {}, 1)).status, 503);
  assert.equal(always, 3);
});
