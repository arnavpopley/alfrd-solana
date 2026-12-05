import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  address,
  date,
  id,
  note,
  nullableSignature,
  record,
  signature,
  state,
  text,
} from '../../src/payments/values.ts';

// A payee is paid by name. The payer never types an address: the payee sets it on their own
// page and proves it with a two-way test payment (a Satoshi test). Only a verified payee
// with an unexpired pass can be put into a payout.
export const PROBE_AMOUNT = '0.010000';
export const PROBE_WINDOW_MS = 30 * 60_000;
export const PASS_TTL_MS = 30 * 24 * 60 * 60_000;
export const MAX_PAYEES = 10;

export const PAYEE_STATUSES = ['unverified', 'probe_sent', 'verified', 'failed'] as const;
export type PayeeStatus = (typeof PAYEE_STATUSES)[number];
export const FAILURE_CODES = [
  'wrong_sender',
  'wrong_recipient',
  'wrong_amount',
  'wrong_mint',
  'not_token_transfer',
  'tx_failed',
  'expired',
  'replayed',
  'delegated',
  'frozen',
  'lookalike',
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

export interface Probe {
  reference: string;
  amount: string;
  signature: string | null;
  sentAt: string;
}
export interface Proof {
  probeSignature: string | null;
  // `return`: a transaction sending the test back. `signed-message`: the supplier signed a
  // challenge naming the test payment, for a wallet that holds no SOL to pay a fee.
  method: 'return' | 'signed-message';
  returnSignature: string;
  verifiedAt: string;
  expiresAt: string;
}
export interface Payee {
  schema: 1;
  id: string;
  name: string;
  contact: string;
  // Opens the payee's own page. Anyone holding it can set the address, so it is private.
  token: string;
  address: string | null;
  attempt: number;
  status: PayeeStatus;
  probe: Probe | null;
  proof: Proof | null;
  failure: { code: FailureCode; reason: string } | null;
  // A verified wallet is locked: the private link alone cannot move it, because whoever holds
  // the link could otherwise swap in their own wallet and pass the test with it. Only the
  // buyer sets this, and it is spent by the next address change.
  changeAllowed?: boolean;
  walletChange?: { from: string; at: string } | null;
  createdAt: string;
  updatedAt: string;
}
export type Verdict =
  | { ok: true; returnSignature: string; method?: Proof['method'] }
  | { ok: false; code: FailureCode; reason: string };

const iso = (ms: number) => new Date(ms).toISOString();
const slug = (v: unknown) => {
  const s = text(v);
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(s))
    throw new Error('Payee ID: use 1-40 lower-case letters, numbers or hyphens');
  return s;
};
const contact = (v: unknown) => {
  const s = text(v).trim();
  if (s.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
    throw new Error('Contact: use an email address');
  return s;
};
const name = (v: unknown) => {
  const s = note(v);
  if (!s) throw new Error('Name: required');
  return s.slice(0, 80);
};

export function parsePayee(value: unknown): Payee {
  const r = record(value);
  if (r.schema !== 1) throw new Error('Unknown payee schema');
  const probe = r.probe === null ? null : record(r.probe);
  const proof = r.proof === null ? null : record(r.proof);
  const failure = r.failure === null ? null : record(r.failure);
  const change = r.walletChange ? record(r.walletChange) : null;
  if (typeof r.attempt !== 'number' || !Number.isSafeInteger(r.attempt) || r.attempt < 0)
    throw new Error('Invalid attempt count');
  return {
    schema: 1,
    id: slug(r.id),
    name: name(r.name),
    contact: contact(r.contact),
    token: id(r.token),
    address: r.address === null ? null : address(r.address),
    attempt: r.attempt,
    status: state(r.status, PAYEE_STATUSES),
    probe: probe && {
      reference: id(probe.reference),
      amount: text(probe.amount),
      signature: nullableSignature(probe.signature),
      sentAt: date(probe.sentAt),
    },
    proof: proof && {
      probeSignature: nullableSignature(proof.probeSignature),
      method: proof.method === 'signed-message' ? 'signed-message' : 'return',
      returnSignature: signature(proof.returnSignature),
      verifiedAt: date(proof.verifiedAt),
      expiresAt: date(proof.expiresAt),
    },
    failure: failure && {
      code: state(failure.code, FAILURE_CODES),
      reason: note(failure.reason) ?? 'Failed',
    },
    changeAllowed: r.changeAllowed === true,
    walletChange: change && { from: address(change.from), at: date(change.at) },
    createdAt: date(r.createdAt),
    updatedAt: date(r.updatedAt),
  };
}

export function newPayee(
  input: { id: unknown; name: unknown; contact: unknown },
  token: string,
  nowMs: number,
): Payee {
  return {
    schema: 1,
    id: slug(input.id),
    name: name(input.name),
    contact: contact(input.contact),
    token: id(token),
    address: null,
    attempt: 0,
    status: 'unverified',
    probe: null,
    proof: null,
    failure: null,
    changeAllowed: false,
    walletChange: null,
    createdAt: iso(nowMs),
    updatedAt: iso(nowMs),
  };
}

export const walletLocked = (p: Payee) => p.status === 'verified' && !p.changeAllowed;
export const LOCKED_REASON =
  'This wallet passed its test and is locked. Ask your customer to allow a change.';

// Two addresses that share their first and last four characters look the same in a
// shortened display. Address poisoning relies on exactly that, so it is refused outright.
export function lookalike(candidate: string, others: readonly string[]): string | null {
  const edge = (s: string) => `${s.slice(0, 4)}${s.slice(-4)}`;
  return others.find((o) => o !== candidate && edge(o) === edge(candidate)) ?? null;
}

// Setting an address always starts a new test. A pass never carries over to a new address.
export function withAddress(
  payee: Payee,
  value: unknown,
  others: readonly string[],
  nowMs: number,
): Payee {
  const next = address(value);
  if (walletLocked(payee)) throw new Error(LOCKED_REASON);
  if (others.includes(next)) throw new Error('That address already belongs to another supplier');
  const moved = payee.status === 'verified' && payee.address !== null && payee.address !== next;
  const base = {
    ...payee,
    address: next,
    changeAllowed: false,
    walletChange:
      moved && payee.address
        ? { from: payee.address, at: iso(nowMs) }
        : (payee.walletChange ?? null),
    attempt: payee.attempt + 1,
    probe: null,
    proof: null,
    updatedAt: iso(nowMs),
  };
  const twin = lookalike(next, others);
  if (twin)
    return {
      ...base,
      status: 'failed',
      failure: {
        code: 'lookalike',
        reason:
          'This address starts and ends like another supplier’s address. A person must review it.',
      },
    };
  return { ...base, status: 'unverified', failure: null };
}

// The probe reference is fixed per payee and attempt, so sending it twice cannot pay twice.
export const probeReference = (payee: Payee) => `probe-${payee.id}-${payee.attempt}`;

export function withProbe(payee: Payee, sent: { signature: string | null }, nowMs: number): Payee {
  if (!payee.address) throw new Error('Set an address first');
  if (payee.status === 'verified') throw new Error('Already verified');
  if (payee.failure?.code === 'lookalike') throw new Error(payee.failure.reason);
  return {
    ...payee,
    status: 'probe_sent',
    probe: {
      reference: probeReference(payee),
      amount: PROBE_AMOUNT,
      signature: sent.signature,
      sentAt: payee.probe?.sentAt ?? iso(nowMs),
    },
    failure: null,
    updatedAt: iso(nowMs),
  };
}

export function withVerdict(payee: Payee, verdict: Verdict, nowMs: number): Payee {
  if (!payee.probe || !payee.address) throw new Error('No test payment is waiting');
  if (payee.status === 'verified') return payee;
  if (nowMs - Date.parse(payee.probe.sentAt) > PROBE_WINDOW_MS)
    return {
      ...payee,
      status: 'failed',
      failure: { code: 'expired', reason: 'The return arrived after the 30-minute window.' },
      updatedAt: iso(nowMs),
    };
  if (!verdict.ok)
    return {
      ...payee,
      status: 'failed',
      failure: { code: verdict.code, reason: verdict.reason },
      updatedAt: iso(nowMs),
    };
  return {
    ...payee,
    status: 'verified',
    proof: {
      probeSignature: payee.probe.signature,
      method: verdict.method ?? 'return',
      returnSignature: signature(verdict.returnSignature),
      verifiedAt: iso(nowMs),
      expiresAt: iso(nowMs + PASS_TTL_MS),
    },
    failure: null,
    updatedAt: iso(nowMs),
  };
}

// The single rule a payout is checked against. Anything short of a live pass is refused.
export function payable(payee: Payee, nowMs: number): { ok: boolean; reason: string | null } {
  if (!payee.address) return { ok: false, reason: `${payee.name} has not set a wallet address.` };
  if (payee.status !== 'verified' || !payee.proof)
    return {
      ok: false,
      reason:
        payee.status === 'failed'
          ? `${payee.name} failed the wallet test: ${payee.failure?.reason ?? 'unknown reason'}`
          : `${payee.name} has not passed the wallet test yet.`,
    };
  if (Date.parse(payee.proof.expiresAt) <= nowMs)
    return { ok: false, reason: `${payee.name}'s wallet test has expired. Run it again.` };
  return { ok: true, reason: null };
}

// What the payee's own page may see: nothing about the contact or the private link.
export const payeeView = (p: Payee) => ({
  id: p.id,
  name: p.name,
  address: p.address,
  status: p.status,
  probe: p.probe && {
    amount: p.probe.amount,
    signature: p.probe.signature,
    sentAt: p.probe.sentAt,
  },
  proof: p.proof,
  failure: p.failure,
  locked: walletLocked(p),
});
// What the payer's desk sees. It includes the private link so the payer can pass it on.
export const deskView = (p: Payee, nowMs: number) => ({
  ...payeeView(p),
  contact: p.contact,
  link: `/template/payee/?t=${p.token}`,
  payable: payable(p, nowMs),
  changeAllowed: p.changeAllowed === true,
  walletChange: p.walletChange ?? null,
});

export interface PayeeStore {
  list(): Promise<Payee[]>;
  get(payeeId: string): Promise<Payee | null>;
  byToken(token: string): Promise<Payee | null>;
  byAddress(value: string): Promise<Payee | null>;
  create(input: { id: unknown; name: unknown; contact: unknown }): Promise<Payee>;
  // Reads, changes and writes one payee as a single step, so two requests cannot interleave.
  update(
    payeeId: string,
    change: (current: Payee, all: Payee[]) => Payee | Promise<Payee>,
  ): Promise<Payee>;
}

export function createPayeeStore(
  dir: string,
  deps: { now?: () => number; newToken?: () => string } = {},
): PayeeStore {
  const path = join(dir, 'payees.json');
  const now = deps.now ?? Date.now;
  const newToken = deps.newToken ?? (() => randomBytes(16).toString('hex'));
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };
  async function read(): Promise<Payee[]> {
    try {
      const data: unknown = JSON.parse(await readFile(path, 'utf8'));
      if (!Array.isArray(data)) throw new Error('Payee file is damaged');
      return data.map(parsePayee);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }
  async function write(all: Payee[]): Promise<void> {
    const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    await mkdir(dir, { recursive: true });
    await writeFile(temporary, `${JSON.stringify(all.map(parsePayee), null, 2)}\n`);
    await rename(temporary, path);
  }
  return {
    list: read,
    async get(payeeId) {
      return (await read()).find((p) => p.id === payeeId) ?? null;
    },
    async byToken(token) {
      return (await read()).find((p) => p.token === token) ?? null;
    },
    async byAddress(value) {
      return (await read()).find((p) => p.address === value) ?? null;
    },
    create(input) {
      return exclusive(async () => {
        const all = await read();
        const payee = newPayee(input, newToken(), now());
        if (all.length >= MAX_PAYEES) throw new Error(`This demo holds up to ${MAX_PAYEES} payees`);
        if (all.some((p) => p.id === payee.id)) throw new Error('That payee ID is already used');
        await write([...all, payee]);
        return payee;
      });
    },
    update(payeeId, change) {
      return exclusive(async () => {
        const all = await read();
        const index = all.findIndex((p) => p.id === payeeId);
        const current = all[index];
        if (!current) throw new Error('No such payee');
        const next = parsePayee(await change(current, all));
        if (next.id !== current.id || next.token !== current.token)
          throw new Error('A payee keeps its ID and link');
        await write(all.map((p, i) => (i === index ? next : p)));
        return next;
      });
    },
  };
}
