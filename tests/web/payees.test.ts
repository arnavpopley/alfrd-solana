import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPayeeStore,
  deskView,
  lookalike,
  newPayee,
  PASS_TTL_MS,
  payable,
  payeeView,
  PROBE_WINDOW_MS,
  probeReference,
  withAddress,
  withProbe,
  withVerdict,
} from '../../examples/alfrd-kit/payees.ts';
import { a, b, c, sig } from '../helpers/fixtures.ts';

const T0 = Date.parse('2026-12-05T12:00:00.000Z');
const fresh = () =>
  newPayee({ id: 'maria', name: 'Maria Silva', contact: 'maria@example.com' }, 'tok_1', T0);
const verified = () => {
  const sent = withProbe(withAddress(fresh(), a, [], T0), { signature: sig }, T0);
  return withVerdict(sent, { ok: true, returnSignature: sig }, T0 + 5_000);
};

test('a new payee has no address and cannot be paid', () => {
  const p = fresh();
  assert.equal(p.address, null);
  assert.equal(p.status, 'unverified');
  assert.deepEqual(payable(p, T0), {
    ok: false,
    reason: 'Maria Silva has not set a wallet address.',
  });
});

test('payee input is validated', () => {
  const base = { id: 'maria', name: 'Maria', contact: 'maria@example.com' };
  assert.throws(() => newPayee({ ...base, id: 'Maria Silva' }, 't', T0), /Payee ID/);
  assert.throws(() => newPayee({ ...base, contact: 'not-an-email' }, 't', T0), /Contact/);
  assert.throws(() => newPayee({ ...base, name: '' }, 't', T0));
  assert.throws(() => withAddress(fresh(), 'not-an-address', [], T0));
});

test('an address alone is never enough: the payee must pass the two-way test', () => {
  const withAddr = withAddress(fresh(), a, [], T0);
  assert.equal(payable(withAddr, T0).ok, false);
  const sent = withProbe(withAddr, { signature: sig }, T0);
  assert.equal(sent.status, 'probe_sent');
  assert.equal(sent.probe?.amount, '0.010000');
  assert.equal(payable(sent, T0).ok, false);
  const done = withVerdict(sent, { ok: true, returnSignature: sig }, T0 + 5_000);
  assert.equal(done.status, 'verified');
  assert.equal(done.proof?.returnSignature, sig);
  assert.deepEqual(payable(done, T0 + 6_000), { ok: true, reason: null });
});

test('a failed test names its reason and blocks payment', () => {
  const sent = withProbe(withAddress(fresh(), a, [], T0), { signature: sig }, T0);
  const failed = withVerdict(
    sent,
    { ok: false, code: 'wrong_sender', reason: 'The return came from a different wallet.' },
    T0 + 1_000,
  );
  assert.equal(failed.status, 'failed');
  assert.equal(failed.failure?.code, 'wrong_sender');
  const verdict = payable(failed, T0 + 2_000);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason ?? '', /different wallet/);
});

test('a return after the window fails as expired, even if it is otherwise valid', () => {
  const sent = withProbe(withAddress(fresh(), a, [], T0), { signature: sig }, T0);
  const late = withVerdict(sent, { ok: true, returnSignature: sig }, T0 + PROBE_WINDOW_MS + 1);
  assert.equal(late.status, 'failed');
  assert.equal(late.failure?.code, 'expired');
});

test('a pass lapses after its lifetime', () => {
  const p = verified();
  assert.equal(payable(p, T0 + PASS_TTL_MS).ok, true);
  const later = payable(p, T0 + 5_000 + PASS_TTL_MS);
  assert.equal(later.ok, false);
  assert.match(later.reason ?? '', /expired/);
});

test('a verified wallet is locked; once the buyer allows it, a change starts a new test', () => {
  const p = verified();
  assert.throws(() => withAddress(p, b, [], T0 + 30_000), /locked/);
  const moved = withAddress({ ...p, changeAllowed: true }, b, [a], T0 + 60_000);
  assert.equal(moved.changeAllowed, false);
  assert.equal(moved.walletChange?.from, p.address);
  assert.equal(moved.address, b);
  assert.equal(moved.status, 'unverified');
  assert.equal(moved.proof, null);
  assert.equal(moved.probe, null);
  assert.equal(payable(moved, T0 + 61_000).ok, false);
  assert.notEqual(probeReference(moved), probeReference(p));
});

test('the probe reference is stable per attempt, so a repeat cannot pay twice', () => {
  const withAddr = withAddress(fresh(), a, [], T0);
  assert.equal(probeReference(withAddr), 'probe-maria-1');
  const once = withProbe(withAddr, { signature: null }, T0);
  const again = withProbe(once, { signature: sig }, T0 + 9_000);
  assert.equal(again.probe?.reference, once.probe?.reference);
  assert.equal(again.probe?.sentAt, once.probe?.sentAt);
  assert.equal(again.probe?.signature, sig);
});

test('an address that looks like another payee’s is refused for review', () => {
  const twin = `${a.slice(0, 4)}${b.slice(4, -4)}${a.slice(-4)}`;
  assert.equal(lookalike(twin, [a, c]), a);
  assert.equal(lookalike(b, [a, c]), null);
  assert.equal(lookalike(a, [a]), null);
});

test('an address already used by another payee is rejected', () => {
  assert.throws(() => withAddress(fresh(), a, [a], T0), /another supplier/);
});

test('the payee page never sees the contact or the private link', () => {
  const p = verified();
  const mine = JSON.stringify(payeeView(p));
  assert.equal(mine.includes('maria@example.com'), false);
  assert.equal(mine.includes('tok_1'), false);
  const desk = deskView(p, T0 + 6_000);
  assert.equal(desk.link, '/template/payee/?t=tok_1');
  assert.equal(desk.payable.ok, true);
});

test('the store persists payees, finds them by link and serialises updates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'alfrd-payees-'));
  try {
    let n = 0;
    const store = createPayeeStore(dir, { now: () => T0, newToken: () => `tok_${++n}` });
    const maria = await store.create({ id: 'maria', name: 'Maria', contact: 'maria@example.com' });
    await store.create({ id: 'ken', name: 'Ken', contact: 'ken@example.com' });
    await assert.rejects(
      store.create({ id: 'maria', name: 'Other', contact: 'o@example.com' }),
      /already used/,
    );
    assert.equal((await store.byToken(maria.token))?.id, 'maria');
    assert.equal(await store.byToken('nope'), null);

    await Promise.all([
      store.update('maria', (p, all) =>
        withAddress(
          p,
          a,
          all.flatMap((o) => (o.address && o.id !== p.id ? [o.address] : [])),
          T0,
        ),
      ),
      store.update('ken', (p, all) =>
        withAddress(
          p,
          b,
          all.flatMap((o) => (o.address && o.id !== p.id ? [o.address] : [])),
          T0,
        ),
      ),
    ]);
    const reopened = createPayeeStore(dir);
    assert.equal((await reopened.get('maria'))?.address, a);
    assert.equal((await reopened.byAddress(b))?.id, 'ken');
    await assert.rejects(
      reopened.update('zed', (p) => p),
      /No such payee/,
    );
    await assert.rejects(
      reopened.update('ken', (p) => ({ ...p, token: 'changed' })),
      /keeps its ID and link/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
