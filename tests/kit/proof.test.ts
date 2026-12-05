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

test('a signed-message proof passes only for the supplier key over this exact challenge', async () => {
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { base58Encode, challengeMessage } = await import('../../src/solana/message.ts');
  const { checkSignedProof } = await import('../../src/solana/proof.ts');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const wallet = base58Encode(publicKey.export({ format: 'der', type: 'spki' }).subarray(12));
  const signWith = (text: string) => base58Encode(sign(null, Buffer.from(text), privateKey));
  const fetcher = chain({ [probe]: { from: buyer, time: 100 } });
  const realChain = async (url: unknown, init?: { body?: unknown }) => {
    const reply = (await (await fetcher(url, init)).json()) as any;
    if (reply.result) {
      const swap = (o: string) => (o === supplier ? wallet : o);
      for (const k of reply.result.transaction.message.accountKeys) k.pubkey = swap(k.pubkey);
      for (const side of ['preTokenBalances', 'postTokenBalances'])
        for (const bal of reply.result.meta[side]) bal.owner = swap(bal.owner);
    }
    return new Response(JSON.stringify(reply));
  };
  const message = challengeMessage({ wallet, buyer, probe });
  const ok = await checkSignedProof(
    { probe, messageSignature: signWith(message), buyer, supplier: wallet },
    realChain,
  );
  assert.deepEqual(ok.problems, []);
  const otherText = await checkSignedProof(
    { probe, messageSignature: signWith(message + '!'), buyer, supplier: wallet },
    realChain,
  );
  assert.equal(otherText.pass, false);
});
