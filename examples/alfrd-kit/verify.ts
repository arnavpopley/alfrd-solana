import { type Client, type Fetch } from '../../src/payments/client.ts';
import { demoAmount, record, signature, text } from '../../src/payments/values.ts';
import { wallets, type Wallet } from '../../src/payments/wallets.ts';
import { explorer, inspectReturn, inspectTransaction } from '../../src/solana/transactions.ts';
import { type createOperations, OperationError } from './operations.ts';
import {
  deskView,
  FAILURE_CODES,
  type FailureCode,
  payable,
  type Payee,
  type PayeeStore,
  payeeView,
  PROBE_AMOUNT,
  probeReference,
  type Verdict,
  withAddress,
  withProbe,
  withVerdict,
} from './payees.ts';

export interface VerifyDeps {
  sdp(): { client: Client; wallet: Wallet };
  payees: PayeeStore;
  operations: ReturnType<typeof createOperations>;
  now: () => number;
  fetcher?: Fetch | undefined;
  // Told about each verdict and each refused batch. It must never block or fail a payment.
  notify?: ((event: Record<string, unknown>) => void) | undefined;
}

// A return may be a little older than the server's clock says the probe is.
const CLOCK_SKEW_MS = 60_000;
const returnReference = (payee: Payee) => `return-${payee.id}-${payee.attempt}`;
const failureCode = (code: string): FailureCode =>
  (FAILURE_CODES as readonly string[]).includes(code)
    ? (code as FailureCode)
    : 'not_token_transfer';

export function createVerification(deps: VerifyDeps) {
  const { payees, operations } = deps;
  const probeApprovals = new Map<string, string>();
  const stamp = () => new Date(deps.now()).toISOString();
  const field = <T>(work: () => T): T => {
    try {
      return work();
    } catch (e) {
      throw new OperationError(400, e instanceof Error ? e.message : 'Invalid input');
    }
  };
  async function byId(value: unknown): Promise<Payee> {
    const payee = await payees.get(field(() => text(value)));
    if (!payee) throw new OperationError(404, 'No such payee');
    return payee;
  }
  async function byToken(value: unknown): Promise<Payee> {
    const payee = typeof value === 'string' && value ? await payees.byToken(value) : null;
    if (!payee) throw new OperationError(404, 'This link is not valid');
    return payee;
  }
  const signatureOf = (view: unknown): string | null => {
    const found = record(view).signature;
    return typeof found === 'string' ? found : null;
  };

  // SDP may accept a transfer before it has a signature, so the probe's is filled in later.
  async function withProbeSignature(payee: Payee): Promise<Payee> {
    if (payee.status !== 'probe_sent' || !payee.probe || payee.probe.signature) return payee;
    const found = signatureOf(await operations.status('transfer', payee.probe.reference));
    if (!found) return payee;
    return payees.update(payee.id, (p) =>
      p.status === 'probe_sent' ? withProbe(p, { signature: found }, deps.now()) : p,
    );
  }

  function announce(payee: Payee) {
    if (payee.status !== 'verified' && payee.status !== 'failed') return;
    deps.notify?.({
      event: payee.status === 'verified' ? 'payee.verified' : 'payee.failed',
      payee: { id: payee.id, name: payee.name, address: payee.address },
      ...(payee.failure ? { reason: payee.failure.reason, code: payee.failure.code } : {}),
      proof: payee.proof && {
        probe: payee.proof.probeSignature ? explorer(payee.proof.probeSignature) : null,
        return: explorer(payee.proof.returnSignature),
      },
      at: stamp(),
    });
  }
  async function conclude(payee: Payee, verdict: Verdict) {
    const next = await payees.update(payee.id, (p) => withVerdict(p, verdict, deps.now()));
    announce(next);
    return { state: next.status, payee: payeeView(next) };
  }
  const waiting = (payee: Payee, message: string, returnSignature: string | null = null) => ({
    state: 'waiting' as const,
    message,
    returnSignature,
    payee: payeeView(payee),
  });

  return {
    async list() {
      const all = await payees.list();
      const fresh = await Promise.all(all.map((p) => withProbeSignature(p).catch(() => p)));
      return { payees: fresh.map((p) => deskView(p, deps.now())) };
    },
    async create(body: Record<string, unknown>) {
      const payee = await payees.create({ id: body.id, name: body.name, contact: body.contact });
      return { payee: deskView(payee, deps.now()) };
    },
    async view(token: unknown) {
      return {
        payee: payeeView(await byToken(token)),
        probeAmount: PROBE_AMOUNT,
        returnTo: deps.sdp().wallet.address,
      };
    },
    async setAddress(body: Record<string, unknown>) {
      const payee = await byToken(body.token);
      const payer = deps.sdp().wallet.address;
      const next = await payees.update(payee.id, (p, all) => {
        if (body.address === payer) throw new Error('That is the paying wallet');
        const others = all.flatMap((o) => (o.id !== p.id && o.address ? [o.address] : []));
        return withAddress(p, body.address, others, deps.now());
      });
      announce(next);
      return { payee: payeeView(next) };
    },

    // The probe moves funds, so it takes the same preview and approval as any transfer.
    async probePreview(body: Record<string, unknown>) {
      const payee = await byId(body.id);
      if (!payee.address) throw new OperationError(409, `${payee.name} has not set an address.`);
      if (payee.status === 'verified') throw new OperationError(409, 'Already verified');
      if (payee.status === 'failed')
        throw new OperationError(
          409,
          `${payee.name} failed the wallet test and must set their address again.`,
        );
      const out = await operations.preview(
        'transfer',
        { reference: probeReference(payee), destination: payee.address, amount: PROBE_AMOUNT },
        { probe: true },
      );
      if ('token' in out && out.token) probeApprovals.set(out.token, payee.id);
      return { ...out, payee: { id: payee.id, name: payee.name } };
    },
    async probeExecute(body: Record<string, unknown>) {
      const payee = await byId(body.id);
      const token = typeof body.token === 'string' ? body.token : '';
      if (probeApprovals.get(token) !== payee.id)
        throw new OperationError(400, 'This approval is not for this payee. Preview again.');
      probeApprovals.delete(token);
      const sent = await operations.execute({ token });
      const next = await payees.update(payee.id, (p) =>
        p.status === 'verified' ? p : withProbe(p, { signature: signatureOf(sent) }, deps.now()),
      );
      return { payee: deskView(next, deps.now()), operation: sent };
    },

    // The payee sends the probe back. A project wallet returns it through SDP; any other
    // wallet returns it itself and gives the transaction signature. Either way the verdict
    // comes from the finalized chain record, not from what the payee or the provider says.
    async giveBack(body: Record<string, unknown>) {
      const found = await byToken(body.token);
      if (found.status === 'verified') return { state: found.status, payee: payeeView(found) };
      if (found.status !== 'probe_sent' || !found.probe || !found.address)
        throw new OperationError(409, 'No test payment is waiting. Ask the payer to send one.');
      const payee = await withProbeSignature(found);
      const address = found.address;
      const { client, wallet } = deps.sdp();
      if (!payee.probe?.signature)
        return waiting(payee, 'The test payment is on its way. Waiting for its transaction.');
      const probe = await inspectTransaction(
        payee.probe.signature,
        { destination: address, amount: PROBE_AMOUNT },
        deps.fetcher,
      );
      if (probe.status === 'not-finalized-or-unavailable')
        return waiting(payee, 'Waiting for the test payment to become final.');
      if (!('rejections' in probe)) throw new Error('Unexpected probe inspection');
      const probeFault = probe.rejections[0];
      if (probeFault)
        return conclude(payee, {
          ok: false,
          code: failureCode(probeFault.code),
          reason: `The test payment did not arrive: ${probeFault.reason}`,
        });

      let returned: string | null;
      if (body.signature !== undefined && body.signature !== null && body.signature !== '') {
        returned = field(() => signature(text(body.signature).trim()));
      } else {
        const own = (await wallets(client)).find(
          (w) => w.address === address && w.custodyId !== wallet.custodyId,
        );
        if (!own)
          throw new OperationError(
            400,
            'Send the test payment back from your wallet, then paste the transaction signature.',
          );
        const reference = returnReference(payee);
        returned =
          signatureOf(
            await operations.sendFrom(own, {
              reference,
              destination: wallet.address,
              amount: demoAmount(PROBE_AMOUNT),
            }),
          ) ?? signatureOf(await operations.status('transfer', reference));
        if (!returned)
          return waiting(payee, 'The return is on its way. Waiting for its transaction.');
      }
      const back = await inspectReturn(
        returned,
        { from: address, to: wallet.address, amount: PROBE_AMOUNT },
        deps.fetcher,
      );
      if (back.status === 'not-finalized-or-unavailable')
        return waiting(payee, 'Waiting for the return to become final.', returned);
      const fault = back.rejections[0];
      if (fault)
        return conclude(payee, { ok: false, code: failureCode(fault.code), reason: fault.reason });
      // A return that predates this probe is an old transaction replayed, not a fresh proof.
      const sentAt = Date.parse(payee.probe.sentAt);
      if (
        !('blockTime' in back) ||
        back.blockTime === null ||
        back.blockTime * 1000 < sentAt - CLOCK_SKEW_MS
      )
        return conclude(payee, {
          ok: false,
          code: 'replayed',
          reason: 'That transaction is older than this test payment, so it proves nothing new.',
        });
      return conclude(payee, { ok: true, returnSignature: returned });
    },

    // The desk pays by name. Addresses come from the payee records, never from the form.
    async payoutPreview(body: Record<string, unknown>) {
      const rows = Array.isArray(body.recipients) ? body.recipients : [];
      if (rows.length < 1) throw new OperationError(400, 'Choose at least one payee');
      const chosen = [];
      for (const row of rows) {
        const r = record(row);
        chosen.push({ payee: await byId(r.id), amount: field(() => demoAmount(r.amount)) });
      }
      const reasons = chosen.flatMap(({ payee }) => {
        const verdict = payable(payee, deps.now());
        return verdict.ok ? [] : [verdict.reason ?? `${payee.name} is not verified.`];
      });
      const reference = field(() => text(body.reference));
      if (reasons.length) {
        deps.notify?.({ event: 'batch.previewed', reference, refused: reasons, at: stamp() });
        return {
          preview: {
            kind: 'payout' as const,
            reference,
            recipients: chosen.map(({ payee, amount }) => ({
              reference: payee.id,
              destination: payee.address,
              amount,
            })),
            repeat: null,
            notes: reasons,
            ok: false,
          },
        };
      }
      const out = await operations.preview('payout', {
        reference,
        recipients: chosen.map(({ payee, amount }) => ({
          reference: payee.id,
          destination: payee.address,
          amount,
        })),
      });
      deps.notify?.({
        event: 'batch.previewed',
        reference,
        payees: chosen.map(({ payee }) => payee.id),
        refused: [],
        at: stamp(),
      });
      return out;
    },
  };
}

// Posts each event to an n8n webhook. A slow or failing webhook is logged and dropped.
export function webhookNotifier(url: string, fetcher: Fetch = fetch) {
  const target = new URL(url);
  if (target.protocol !== 'https:' && target.hostname !== 'localhost')
    throw new Error('N8N_WEBHOOK_URL must use https');
  return (event: Record<string, unknown>) => {
    fetcher(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3_000),
      body: JSON.stringify(event),
    }).then(
      (r) => {
        if (!r.ok) console.error(`Webhook answered HTTP ${r.status} for ${String(event.event)}`);
      },
      () => console.error(`Webhook did not answer for ${String(event.event)}`),
    );
  };
}
