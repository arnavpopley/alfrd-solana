import { type Client, type Fetch } from '../../src/payments/client.ts';
import { demoAmount, record, signature, text, units } from '../../src/payments/values.ts';
import { balance, wallets, type Wallet } from '../../src/payments/wallets.ts';
import { walletRisks } from '../../src/solana/accounts.ts';
import { challengeMessage, verifySignedMessage } from '../../src/solana/message.ts';
import { explorer, inspectReturn, inspectTransaction } from '../../src/solana/transactions.ts';
import { type createOperations, OperationError } from './operations.ts';
import {
  deskView,
  FAILURE_CODES,
  type FailureCode,
  LOCKED_REASON,
  payable,
  type Payee,
  type PayeeStore,
  payeeView,
  PROBE_AMOUNT,
  probeReference,
  type Verdict,
  withAddress,
  withProbe,
  walletLocked,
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
  // A probe approval names the supplier and the exact wallet and attempt it was previewed for.
  const probeApprovals = new Map<string, { id: string; address: string; attempt: number }>();
  const fundChecks = new Map<string, number[]>();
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
  // Returns a response when the test payment is not yet final or did not arrive; null when it
  // landed exactly, so the caller can go on to judge the supplier's half.
  async function probeLanded(payee: Payee, address: string) {
    const probe = await inspectTransaction(
      payee.probe?.signature ?? '',
      { destination: address, amount: PROBE_AMOUNT },
      deps.fetcher,
    );
    if (probe.status === 'not-finalized-or-unavailable')
      return waiting(payee, 'Waiting for the test payment to become final.');
    if (!('rejections' in probe)) throw new Error('Unexpected probe inspection');
    const fault = probe.rejections[0];
    if (!fault) return null;
    return conclude(payee, {
      ok: false,
      code: failureCode(fault.code),
      reason: `The test payment did not arrive: ${fault.reason}`,
    });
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
      const payee = await withProbeSignature(await byToken(token));
      const buyer = deps.sdp().wallet.address;
      return {
        payee: payeeView(payee),
        probeAmount: PROBE_AMOUNT,
        returnTo: buyer,
        challenge:
          payee.status === 'probe_sent' && payee.address && payee.probe?.signature
            ? challengeMessage({ wallet: payee.address, buyer, probe: payee.probe.signature })
            : null,
      };
    },

    // For a supplier wallet with no SOL to pay a fee: the test payment proves the wallet
    // receives USDC, and an ed25519 signature over a challenge naming that payment proves the
    // key holder controls it. A wrong signature is refused, not recorded as a failure.
    async signChallenge(body: Record<string, unknown>) {
      const found = await byToken(body.token);
      if (found.status === 'verified') return { state: found.status, payee: payeeView(found) };
      if (found.status !== 'probe_sent' || !found.probe || !found.address)
        throw new OperationError(409, 'No test payment is waiting. Ask the buyer to send one.');
      const payee = await withProbeSignature(found);
      const address = found.address;
      if (!payee.probe?.signature)
        return waiting(payee, 'The test payment is on its way. Waiting for its transaction.');
      const landed = await probeLanded(payee, address);
      if (landed) return landed;
      const message = challengeMessage({
        wallet: address,
        buyer: deps.sdp().wallet.address,
        probe: payee.probe.signature,
      });
      const signed = field(() => text(body.signature).trim());
      let valid = false;
      try {
        valid = verifySignedMessage(address, message, signed);
      } catch {
        valid = false;
      }
      if (!valid)
        throw new OperationError(
          400,
          'That signature does not match this wallet and message. Sign the exact message shown.',
        );
      const risk = (await walletRisks(address, deps.fetcher))[0];
      if (risk) return conclude(payee, { ok: false, code: risk.code, reason: risk.reason });
      return conclude(payee, { ok: true, returnSignature: signed, method: 'signed-message' });
    },
    async setAddress(body: Record<string, unknown>) {
      const payee = await byToken(body.token);
      const payer = deps.sdp().wallet.address;
      const next = await payees.update(payee.id, (p, all) => {
        if (walletLocked(p)) throw new OperationError(409, LOCKED_REASON);
        if (body.address === payer) throw new Error('That is the paying wallet');
        const others = all.flatMap((o) => (o.id !== p.id && o.address ? [o.address] : []));
        return withAddress(p, body.address, others, deps.now());
      });
      announce(next);
      if (next.walletChange?.at === next.updatedAt)
        deps.notify?.({
          event: 'payee.wallet_changed',
          payee: { id: next.id, name: next.name, address: next.address },
          from: next.walletChange.from,
          at: next.updatedAt,
        });
      return { payee: payeeView(next) };
    },

    // The buyer's deliberate unlock, made after confirming the change with the supplier on a
    // contact already on file. The new wallet still has to pass its own test.
    async allowChange(body: Record<string, unknown>) {
      const payee = await byId(body.id);
      if (payee.status !== 'verified')
        throw new OperationError(409, `${payee.name}'s wallet is not locked.`);
      const next = await payees.update(payee.id, (p) =>
        p.status === 'verified' ? { ...p, changeAllowed: true, updatedAt: stamp() } : p,
      );
      return { payee: deskView(next, deps.now()) };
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
      if ('token' in out && out.token)
        probeApprovals.set(out.token, {
          id: payee.id,
          address: payee.address,
          attempt: payee.attempt,
        });
      return { ...out, payee: { id: payee.id, name: payee.name } };
    },
    async probeExecute(body: Record<string, unknown>) {
      const payee = await byId(body.id);
      const token = typeof body.token === 'string' ? body.token : '';
      const approval = probeApprovals.get(token);
      if (approval?.id !== payee.id)
        throw new OperationError(400, 'This approval is not for this supplier. Preview again.');
      probeApprovals.delete(token);
      if (approval.address !== payee.address || approval.attempt !== payee.attempt)
        throw new OperationError(
          409,
          'The supplier changed their wallet after this preview. Nothing was sent. Preview again.',
        );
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
        throw new OperationError(409, 'No test payment is waiting. Ask the buyer to send one.');
      const payee = await withProbeSignature(found);
      const address = found.address;
      const { client, wallet } = deps.sdp();
      if (!payee.probe?.signature)
        return waiting(payee, 'The test payment is on its way. Waiting for its transaction.');
      const landed = await probeLanded(payee, address);
      if (landed) return landed;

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
      const risk = (await walletRisks(address, deps.fetcher))[0];
      if (risk) return conclude(payee, { ok: false, code: risk.code, reason: risk.reason });
      return conclude(payee, { ok: true, returnSignature: returned });
    },

    // The desk pays invoices. Each row names a supplier and an invoice number; the address
    // always comes from the supplier's record, never from the form.
    async payoutPreview(body: Record<string, unknown>) {
      const rows = Array.isArray(body.recipients) ? body.recipients : [];
      if (rows.length < 1) throw new OperationError(400, 'Choose at least one invoice to pay');
      const chosen: { payee: Payee; invoice: string; amount: string }[] = [];
      const invoices = new Set<string>();
      for (const row of rows) {
        const r = record(row);
        const payee = await byId(r.id);
        const invoice = field(() => invoiceNumber(r.invoice, payee.id));
        if (invoices.has(invoice.toLowerCase()))
          throw new OperationError(400, `Invoice ${invoice} appears twice in this run`);
        invoices.add(invoice.toLowerCase());
        chosen.push({ payee, invoice, amount: field(() => demoAmount(r.amount)) });
      }
      const reasons = chosen.flatMap(({ payee, invoice }) => {
        const why = blocked(payee, deps.now());
        return why ? [`Invoice ${invoice} to ${payee.name} is blocked: ${why}`] : [];
      });
      const reference = field(() => text(body.reference));
      const recipients = chosen.map(({ payee, invoice, amount }) => ({
        reference: invoice,
        destination: payee.address,
        amount,
      }));
      const suppliers = (list: { reference: string }[]) =>
        list.map((r, i) => ({ ...r, supplier: chosen[i]?.payee.name ?? null }));
      deps.notify?.({
        event: 'batch.previewed',
        reference,
        invoices: chosen.map(({ payee, invoice }) => ({ invoice, supplier: payee.id })),
        refused: reasons,
        at: stamp(),
      });
      if (reasons.length)
        return {
          preview: {
            kind: 'payout' as const,
            reference,
            recipients: suppliers(recipients),
            repeat: null,
            notes: reasons,
            ok: false,
          },
        };
      const out = await operations.preview('payout', { reference, recipients });
      return {
        ...out,
        preview: {
          ...out.preview,
          recipients: suppliers(
            (out.preview as { recipients: { reference: string }[] }).recipients,
          ),
        },
      };
    },

    // Lets a supplier see whether the buyer's wallet covers what they are owed. A wallet's
    // balance is public on-chain anyway; this answers yes or no and states the moment, because
    // the buyer can move the money a second later.
    async funds(token: unknown, amount: unknown) {
      const payee = await byToken(token);
      const recent = (fundChecks.get(payee.id) ?? []).filter((t) => deps.now() - t < 600_000);
      if (recent.length >= 10)
        throw new OperationError(429, 'Too many checks. Try again in a few minutes.');
      fundChecks.set(payee.id, [...recent, deps.now()]);
      const wanted = units(field(() => demoAmount(amount)));
      const { client, wallet } = deps.sdp();
      const held = await balance(client, wallet);
      return { covers: held >= wanted, asOf: stamp(), buyer: wallet.address };
    },
  };
}

const INVOICE = /^[A-Za-z0-9_-]{1,100}$/;
function invoiceNumber(value: unknown, fallback: string): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s === '') return fallback;
  if (!INVOICE.test(s)) throw new Error('Invoice number: use letters, numbers, - or _');
  return s;
}
function blocked(payee: Payee, nowMs: number): string | null {
  if (payable(payee, nowMs).ok) return null;
  if (!payee.address) return 'the supplier has not set a wallet address.';
  if (payee.status === 'failed')
    return `the supplier's wallet failed the test (${payee.failure?.reason ?? 'unknown reason'})`;
  if (payee.status === 'verified') return "the supplier's wallet test has expired.";
  return "the supplier's wallet has not passed the test.";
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
