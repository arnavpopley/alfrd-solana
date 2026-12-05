import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { USDC_MINT } from '../../src/payments/values.ts';
import { base58Encode } from '../../src/solana/message.ts';
import { a, b, owner } from '../helpers/fixtures.ts';
import { startApp, verifiedPayee } from '../helpers/server.ts';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const probeSig = '1'.repeat(64);
const returnSig = '1'.repeat(63) + '2';
const maria = { id: 'maria', name: 'Maria Silva', contact: 'maria@example.com' };

type Chain = {
  supplier?: string;
  delegate?: string;
  rpcDown?: boolean;
  finalized?: boolean;
  signer?: string;
  from?: string;
  blockTime?: number | null;
};
// A devnet RPC that knows two transactions: the probe to the payee and the return from them.
function rpc(chain: Chain = {}) {
  const from = chain.from ?? a;
  return async (_url: unknown, init?: { body?: unknown }) => {
    const request = JSON.parse(String(init?.body));
    if (request.method === 'getTokenAccountsByOwner') {
      if (chain.rpcDown) return new Response('down', { status: 503 });
      const info = {
        owner: request.params[0],
        mint: USDC_MINT,
        state: 'initialized',
        ...(chain.delegate ? { delegate: chain.delegate } : {}),
      };
      return new Response(
        JSON.stringify({
          id: 1,
          result: {
            value: [{ pubkey: owner, account: { data: { parsed: { info } } } }],
          },
        }),
      );
    }
    const sig = request.params[0];
    const balance = (accountIndex: number, account: string, amount: string) => ({
      accountIndex,
      mint: USDC_MINT,
      owner: account,
      uiTokenAmount: { amount, decimals: 6 },
    });
    const result =
      sig === probeSig
        ? {
            blockTime: NOW / 1000,
            transaction: {
              signatures: [sig],
              message: { accountKeys: [{ pubkey: chain.supplier ?? a }] },
            },
            meta: {
              err: null,
              preTokenBalances: [],
              postTokenBalances: [balance(0, chain.supplier ?? a, '10000')],
            },
          }
        : chain.finalized === false
          ? null
          : {
              blockTime: chain.blockTime === undefined ? NOW / 1000 + 5 : chain.blockTime,
              transaction: {
                signatures: [sig],
                message: {
                  accountKeys: [from, owner].map((pubkey) => ({
                    pubkey,
                    signer: pubkey === (chain.signer ?? from),
                  })),
                },
              },
              meta: {
                err: null,
                preTokenBalances: [balance(0, from, '10000'), balance(1, owner, '0')],
                postTokenBalances: [balance(0, from, '0'), balance(1, owner, '10000')],
              },
            };
    return new Response(JSON.stringify({ id: 1, result }));
  };
}
async function desk(chain: Chain = {}) {
  const web = await startApp({ now: () => NOW, fetcher: rpc(chain) }, undefined, []);
  const made = (await web.post('/api/payees', maria)).json().payee;
  const token = new URL(made.link, 'http://x').searchParams.get('t')!;
  return { web, token };
}
async function toProbeSent(
  web: Awaited<ReturnType<typeof startApp>>,
  token: string,
  wallet: string = a,
) {
  assert.equal((await web.post('/api/payee/address', { token, address: wallet })).status, 200);
  const preview = await web.post('/api/payees/probe/preview', { id: 'maria' });
  assert.equal(preview.json().preview.amount, '0.010000');
  const sent = await web.post('/api/payees/probe/execute', {
    id: 'maria',
    token: preview.json().token,
  });
  assert.equal(sent.json().payee.status, 'probe_sent');
}
const batch = { reference: 'run-1', recipients: [{ id: 'maria', amount: '0.50' }] };

test('a payee is paid only after the probe is returned from their own address', async () => {
  const { web, token } = await desk();
  try {
    const own = await web.call('GET', `/api/payee?t=${token}`);
    assert.equal(own.json().returnTo, owner);
    assert.ok(!own.text.includes(maria.contact) && !own.text.includes(token));

    const early = await web.post('/api/payees/payout/preview', batch);
    assert.equal(early.json().token, undefined);
    assert.match(
      early.json().preview.notes[0],
      /Invoice maria to Maria Silva is blocked: the supplier has not set a wallet address/,
    );

    await toProbeSent(web, token);
    assert.equal(web.sdp.sends().length, 1);
    assert.equal(web.sdp.sends()[0]?.body.destination, a);
    const waitingBatch = await web.post('/api/payees/payout/preview', batch);
    assert.match(waitingBatch.json().preview.notes[0], /wallet has not passed the test/);

    const back = await web.post('/api/payee/return', { token, signature: returnSig });
    assert.equal(back.json().state, 'verified');
    assert.equal(back.json().payee.proof.returnSignature, returnSig);
    assert.equal(back.json().payee.proof.probeSignature, probeSig);

    const ready = await web.post('/api/payees/payout/preview', batch);
    assert.equal(typeof ready.json().token, 'string');
    assert.equal(ready.json().preview.recipients[0].destination, a);
    assert.equal(web.sdp.executes().length, 1, 'only the probe has been sent');
  } finally {
    await web.close();
  }
});

test('a return from another wallet fails the test and names the reason', async () => {
  const { web, token } = await desk({ from: b });
  try {
    await toProbeSent(web, token);
    const back = await web.post('/api/payee/return', { token, signature: returnSig });
    assert.equal(back.json().state, 'failed');
    assert.equal(back.json().payee.failure.code, 'wrong_sender');
    const refused = await web.post('/api/payees/payout/preview', batch);
    assert.equal(refused.json().token, undefined);
    assert.match(refused.json().preview.notes[0], /wallet failed the test/);
  } finally {
    await web.close();
  }
});

test('a return that predates the probe is a replay', async () => {
  const { web, token } = await desk({ blockTime: NOW / 1000 - 3600 });
  try {
    await toProbeSent(web, token);
    const back = await web.post('/api/payee/return', { token, signature: returnSig });
    assert.equal(back.json().payee.failure.code, 'replayed');
  } finally {
    await web.close();
  }
});

test('a return that is not final yet leaves the payee waiting, not verified or failed', async () => {
  const { web, token } = await desk({ finalized: false });
  try {
    await toProbeSent(web, token);
    const back = await web.post('/api/payee/return', { token, signature: returnSig });
    assert.equal(back.json().state, 'waiting');
    assert.equal(back.json().payee.status, 'probe_sent');
    const none = await web.post('/api/payee/return', { token });
    assert.equal(none.status, 400);
    assert.match(none.json().error, /paste the transaction signature/);
  } finally {
    await web.close();
  }
});

test('a probe approval cannot be spent on another payee, and a bad link opens nothing', async () => {
  const { web, token } = await desk();
  try {
    await web.post('/api/payees', { id: 'ben', name: 'Ben', contact: 'ben@example.com' });
    await web.post('/api/payee/address', { token, address: a });
    const preview = await web.post('/api/payees/probe/preview', { id: 'maria' });
    const wrong = await web.post('/api/payees/probe/execute', {
      id: 'ben',
      token: preview.json().token,
    });
    assert.equal(wrong.status, 400);
    assert.equal(web.sdp.sends().length, 0);
    assert.equal((await web.call('GET', '/api/payee?t=nope')).status, 404);
    assert.equal((await web.post('/api/payee/address', { token, address: owner })).status, 400);
  } finally {
    await web.close();
  }
});

test('the kit payout route refuses an address that is not a verified payee', async () => {
  const web = await startApp({ now: () => NOW }, undefined, [verifiedPayee('ana', a)]);
  try {
    const rows = [
      { reference: 'ana', destination: a, amount: '0.50' },
      { reference: 'stranger', destination: b, amount: '0.30' },
    ];
    const mixed = await web.post('/api/payouts/preview', { reference: 'run-2', recipients: rows });
    assert.equal(mixed.json().token, undefined);
    assert.match(mixed.json().preview.notes[0], /stranger: this address does not belong/);

    const ok = await web.post('/api/payouts/preview', {
      reference: 'run-3',
      recipients: rows.slice(0, 1),
    });
    // The pass is lost between preview and approval: the approval must not pay.
    await web.payees.update('ana', (p) => ({ ...p, status: 'failed', proof: null }));
    const late = await web.post('/api/ops/execute', { token: ok.json().token });
    assert.equal(late.status, 409);
    assert.equal(web.sdp.executes().length, 0);

    const single = await web.post('/api/transfers/preview', {
      reference: 'one-off',
      destination: b,
      amount: '0.10',
    });
    assert.equal(single.json().token, undefined);
    assert.match(single.json().preview.notes[0], /does not belong to a registered supplier/);
    const probeDodge = await web.post('/api/transfers/preview', {
      reference: 'probe-ana-1',
      destination: a,
      amount: '0.01',
    });
    assert.equal(probeDodge.json().token, undefined, 'a probe reference alone opens nothing');
  } finally {
    await web.close();
  }
});

test('invoice numbers become row references and a blocked invoice names the supplier', async () => {
  const web = await startApp({ now: () => NOW }, undefined, [verifiedPayee('ana', a)]);
  try {
    await web.post('/api/payees', {
      id: 'porto',
      name: 'Porto Textiles',
      contact: 'ap@porto.example',
    });
    const mixed = await web.post('/api/payees/payout/preview', {
      reference: 'run-9',
      recipients: [
        { id: 'ana', invoice: 'INV-1041', amount: '0.20' },
        { id: 'porto', invoice: 'INV-1042', amount: '0.30' },
      ],
    });
    assert.equal(mixed.json().token, undefined);
    assert.deepEqual(mixed.json().preview.notes, [
      'Invoice INV-1042 to Porto Textiles is blocked: the supplier has not set a wallet address.',
    ]);
    const ok = await web.post('/api/payees/payout/preview', {
      reference: 'run-9',
      recipients: [{ id: 'ana', invoice: 'INV-1041', amount: '0.20' }],
    });
    assert.equal(ok.json().preview.recipients[0].reference, 'INV-1041');
    assert.equal(ok.json().preview.recipients[0].supplier, 'ana');
    const blank = await web.post('/api/payees/payout/preview', {
      reference: 'run-10',
      recipients: [{ id: 'ana', invoice: '  ', amount: '0.20' }],
    });
    assert.equal(blank.json().preview.recipients[0].reference, 'ana');
    const twice = await web.post('/api/payees/payout/preview', {
      reference: 'run-11',
      recipients: [
        { id: 'ana', invoice: 'INV-1', amount: '0.20' },
        { id: 'porto', invoice: 'inv-1', amount: '0.20' },
      ],
    });
    assert.equal(twice.status, 400);
    const bad = await web.post('/api/payees/payout/preview', {
      reference: 'run-12',
      recipients: [{ id: 'ana', invoice: 'INV 1/2', amount: '0.20' }],
    });
    assert.equal(bad.status, 400);
  } finally {
    await web.close();
  }
});

test('a supplier sees whether the buyer covers an amount, never the balance', async () => {
  const web = await startApp({ now: () => NOW }, undefined, [verifiedPayee('ana', a)]);
  try {
    const yes = await web.call('GET', '/api/payee/funds?t=link-ana&amount=4.50');
    assert.deepEqual(Object.keys(yes.json()).sort(), ['asOf', 'buyer', 'covers']);
    assert.equal(yes.json().covers, true);
    assert.equal(yes.json().buyer, owner);
    assert.ok(!yes.text.includes('5.000000'));
    assert.equal(
      (await web.call('GET', '/api/payee/funds?t=link-ana&amount=6')).json().covers,
      false,
    );
    assert.equal((await web.call('GET', '/api/payee/funds?t=nope&amount=1')).status, 404);
    assert.equal((await web.call('GET', '/api/payee/funds?t=link-ana&amount=1.5e2')).status, 400);
    for (let i = 0; i < 8; i++) await web.call('GET', '/api/payee/funds?t=link-ana&amount=1');
    assert.equal((await web.call('GET', '/api/payee/funds?t=link-ana&amount=1')).status, 429);
  } finally {
    await web.close();
  }
});

test('a wallet with a token delegate fails the test even when the return is perfect', async () => {
  const { web, token } = await desk({ delegate: b });
  try {
    await toProbeSent(web, token);
    const back = await web.post('/api/payee/return', { token, signature: returnSig });
    assert.equal(back.json().state, 'failed');
    assert.equal(back.json().payee.failure.code, 'delegated');
    assert.match(back.json().payee.failure.reason, new RegExp(b));
  } finally {
    await web.close();
  }
});

test('a verified supplier whose wallet gains a delegate, or cannot be checked, is not paid', async () => {
  for (const chain of [{ delegate: b }, { rpcDown: true }]) {
    const web = await startApp({ now: () => NOW, fetcher: rpc(chain) }, undefined, [
      verifiedPayee('ana', a),
    ]);
    try {
      const out = await web.post('/api/payees/payout/preview', {
        reference: 'run-d',
        recipients: [{ id: 'ana', invoice: 'INV-7', amount: '0.20' }],
      });
      assert.equal(out.json().token, undefined);
      assert.match(
        out.json().preview.notes[0],
        chain.delegate ? /INV-7 to ana is blocked: Another address/ : /could not be checked/,
      );
    } finally {
      await web.close();
    }
  }
});

test('an invoice already paid in one run is refused in another, and a blank one is not checked', async () => {
  const web = await startApp({ now: () => NOW }, undefined, [verifiedPayee('ana', a)]);
  try {
    const first = await web.post('/api/payees/payout/preview', {
      reference: 'run-a',
      recipients: [{ id: 'ana', invoice: 'INV-500', amount: '0.20' }],
    });
    assert.equal((await web.post('/api/ops/execute', { token: first.json().token })).status, 200);
    const again = await web.post('/api/payees/payout/preview', {
      reference: 'run-b',
      recipients: [{ id: 'ana', invoice: 'inv-500', amount: '0.20' }],
    });
    assert.equal(again.json().token, undefined);
    assert.deepEqual(again.json().preview.notes, [
      'Invoice inv-500 to ana was already paid in run run-a.',
    ]);
    const viaKit = await web.post('/api/payouts/preview', {
      reference: 'run-c',
      recipients: [{ reference: 'INV-500', destination: a, amount: '0.20' }],
    });
    assert.equal(viaKit.json().token, undefined, 'the kit route cannot pay it again either');
    const sameRun = await web.post('/api/payees/payout/preview', {
      reference: 'run-a',
      recipients: [{ id: 'ana', invoice: 'INV-500', amount: '0.20' }],
    });
    assert.equal(sameRun.json().preview.repeat, 'accepted', 'the same run resumes, not refused');
    const noInvoice = await web.post('/api/payees/payout/preview', {
      reference: 'run-d',
      recipients: [{ id: 'ana', amount: '0.20' }],
    });
    assert.equal(typeof noInvoice.json().token, 'string');
    assert.equal(web.sdp.executes().length, 1);
  } finally {
    await web.close();
  }
});

test('a probe previewed for one wallet is not sent after the supplier changes it', async () => {
  const { web, token } = await desk();
  try {
    await web.post('/api/payee/address', { token, address: a });
    const preview = await web.post('/api/payees/probe/preview', { id: 'maria' });
    await web.post('/api/payee/address', { token, address: b });
    const sent = await web.post('/api/payees/probe/execute', {
      id: 'maria',
      token: preview.json().token,
    });
    assert.equal(sent.status, 409);
    assert.match(sent.json().error, /changed their wallet/);
    assert.equal(web.sdp.sends().length, 0);
  } finally {
    await web.close();
  }
});

// A self-custodied supplier key, as a wallet app holds it.
function supplierKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  return {
    address: base58Encode(raw),
    sign: (message: string) => base58Encode(sign(null, Buffer.from(message, 'utf8'), privateKey)),
  };
}

test('a supplier with no SOL proves control by signing the challenge for this test', async () => {
  const key = supplierKey();
  const { web, token } = await desk({ supplier: key.address });
  try {
    await toProbeSent(web, token, key.address);
    const view = (await web.call('GET', `/api/payee?t=${token}`)).json();
    assert.match(view.challenge, new RegExp(`${key.address}.*${probeSig}.*${owner}`));

    const forged = supplierKey().sign(view.challenge);
    const wrong = await web.post('/api/payee/sign', { token, signature: forged });
    assert.equal(wrong.status, 400, 'another key signing the same text is refused');
    const stale = await web.post('/api/payee/sign', {
      token,
      signature: key.sign(view.challenge.replace(probeSig, returnSig)),
    });
    assert.equal(stale.status, 400, 'a signature naming another test payment is refused');
    assert.equal(
      (await web.call('GET', `/api/payee?t=${token}`)).json().payee.status,
      'probe_sent',
    );

    const ok = await web.post('/api/payee/sign', { token, signature: key.sign(view.challenge) });
    assert.equal(ok.json().state, 'verified');
    assert.equal(ok.json().payee.proof.method, 'signed-message');
    assert.equal(web.sdp.sends().length, 1, 'only the test payment moved funds');
  } finally {
    await web.close();
  }
});

test('a signed challenge does not pass a wallet with a token delegate', async () => {
  const key = supplierKey();
  const { web, token } = await desk({ supplier: key.address, delegate: b });
  try {
    await toProbeSent(web, token, key.address);
    const view = (await web.call('GET', `/api/payee?t=${token}`)).json();
    const out = await web.post('/api/payee/sign', { token, signature: key.sign(view.challenge) });
    assert.equal(out.json().payee.failure.code, 'delegated');
  } finally {
    await web.close();
  }
});

test('a verified wallet is locked: the link alone cannot swap it, only a buyer unlock can', async () => {
  const events: Record<string, unknown>[] = [];
  const web = await startApp({ now: () => NOW, notify: (event) => events.push(event) }, undefined, [
    verifiedPayee('ana', a),
  ]);
  try {
    const swap = await web.post('/api/payee/address', { token: 'link-ana', address: b });
    assert.equal(swap.status, 409);
    assert.match(swap.json().error, /locked/);
    const page = await web.call('GET', '/api/payee?t=link-ana');
    assert.equal(page.json().payee.locked, true);
    assert.equal((await web.payees.get('ana'))?.address, a);

    const unlock = await web.post('/api/payees/allow-change', { id: 'ana' });
    assert.equal(unlock.status, 200);
    assert.equal(unlock.json().payee.changeAllowed, true);

    const moved = await web.post('/api/payee/address', { token: 'link-ana', address: b });
    assert.equal(moved.status, 200);
    assert.equal(moved.json().payee.status, 'unverified');
    assert.equal(moved.json().payee.locked, false);
    const desk = (await web.call('GET', '/api/payees')).json().payees[0];
    assert.equal(desk.changeAllowed, false, 'the unlock is spent by one change');
    assert.equal(desk.walletChange.from, a);
    assert.equal(desk.payable.ok, false, 'the new wallet is not paid until it passes');
    assert.ok(events.some((e) => e.event === 'payee.wallet_changed' && e.from === a));

    assert.equal((await web.post('/api/payees/allow-change', { id: 'ana' })).status, 409);
  } finally {
    await web.close();
  }
});
