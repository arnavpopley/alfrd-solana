import {
  $,
  api,
  applyReadiness,
  copyButton,
  el,
  hideSlip,
  money,
  say as sayIn,
  short,
  showSlip,
  statusBadge,
} from '../shared/kit.js';
import { decimalAmount, decimalUnits, explorerReferences, workflow } from '../shared/workflow.js';

$('mode').textContent = 'Live · devnet test USDC';
const say = (kind, message, details) => sayIn($('notice'), kind, message, details);
const slip = $('slip');
const readiness = await applyReadiness($('readiness'));
const ready = readiness?.state === 'ready';
const explorer = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;

const rows = el('tbody');
const known = new Map();
const result = el('section', { class: 'result', hidden: '' });
const reference = el('input', { value: 'run-001', autocomplete: 'off' });
const total = el('output', { class: 'total', 'aria-live': 'polite' }, '0.00 USDC');
const count = el('output', { 'aria-live': 'polite' }, '0');
const review = el('button', { type: 'submit', class: 'primary' }, 'Review payout');
const trackRef = el('input', { autocomplete: 'off' });

function badge(payee) {
  const [label, tone] =
    payee.status === 'verified'
      ? payee.payable.ok
        ? ['Verified', 'done']
        : ['Pass expired', 'failed']
      : payee.status === 'probe_sent'
        ? ['Test sent, awaiting return', 'pending']
        : payee.status === 'failed'
          ? ['Failed wallet test', 'failed']
          : payee.address
            ? ['Needs wallet test', 'unknown']
            : ['Waiting for address', 'pending'];
  return el('span', { class: 'status', 'data-progress': tone }, label);
}

async function allowChange(payee) {
  say();
  const sure = confirm(
    'Allow ' +
      payee.name +
      ' to change its wallet? Do this only after confirming the change with them on a contact you already hold (' +
      payee.contact +
      '), never one given in the request. The new wallet must pass its own test before any invoice is paid.',
  );
  if (!sure) return;
  try {
    await api('/api/payees/allow-change', { id: payee.id });
    say('ok', payee.name + ' may now set a new wallet. It will need a new test.');
  } catch (error) {
    say('error', error.message, error);
  }
  await refresh();
}

async function sendProbe(payee) {
  say();
  try {
    const { preview: p, token } = await api('/api/payees/probe/preview', { id: payee.id });
    showSlip(slip, {
      title: token ? 'Test payment for ' + payee.name : 'Not sent',
      rows: [
        ['Supplier', payee.name],
        ['To', p.destination],
        ['Amount', money(p.amount) + ' USDC'],
        ['Wallet holds', money(p.available) + ' USDC'],
      ],
      notes: p.notes,
      repeat: p.repeat,
      token,
      approveLabel: 'Approve test payment',
      onApprove: async (approved) => {
        try {
          await api('/api/payees/probe/execute', { id: payee.id, token: approved });
          hideSlip(slip);
          say('ok', 'Test payment sent to ' + payee.name + '. The supplier now sends it back.');
        } catch (error) {
          hideSlip(slip);
          say('error', error.message, error);
        }
        await refresh();
      },
    });
  } catch (error) {
    say('error', error.message, error);
  }
}

function paint(payee) {
  let row = known.get(payee.id);
  if (!row) {
    const invoice = el('input', {
      class: 'invoice',
      'aria-label': 'Invoice number for ' + payee.name,
      placeholder: 'INV-0000',
      autocomplete: 'off',
    });
    const amount = el('input', {
      class: 'amount',
      'aria-label': 'Amount for ' + payee.name,
      inputmode: 'decimal',
      placeholder: '0.00',
      autocomplete: 'off',
    });
    row = { invoice, amount, wallet: el('td'), state: el('td'), actions: el('td') };
    row.tr = el(
      'tr',
      {},
      el('td', {}, el('strong', {}, payee.name), el('small', { class: 'reason' }, payee.contact)),
      row.wallet,
      row.state,
      el('td', {}, invoice),
      el('td', {}, amount),
      row.actions,
    );
    known.set(payee.id, row);
    rows.append(row.tr);
  }
  row.payee = payee;
  row.wallet.replaceChildren(
    payee.address
      ? el('span', { class: 'mono', title: payee.address }, short(payee.address))
      : el('span', { class: 'aside' }, 'Set by the supplier'),
  );
  row.state.replaceChildren(
    badge(payee),
    payee.failure ? el('code', { class: 'failure-code' }, payee.failure.code) : '',
    payee.payable.ok ? '' : el('small', { class: 'reason' }, payee.payable.reason),
    payee.walletChange
      ? el(
          'small',
          { class: 'reason wallet-change' },
          'Wallet changed from ' +
            short(payee.walletChange.from) +
            ' on ' +
            new Date(payee.walletChange.at).toLocaleString() +
            '. Confirm it with the supplier on a contact you already hold.',
        )
      : '',
  );
  const actions = el('div', { class: 'cell-actions' });
  if (payee.status === 'verified' && payee.proof) {
    if (payee.proof.probeSignature)
      actions.append(
        el(
          'a',
          { href: explorer(payee.proof.probeSignature), target: '_blank', rel: 'noreferrer' },
          'Test sent',
        ),
      );
    actions.append(
      payee.proof.method === 'signed-message'
        ? el('span', { class: 'aside' }, 'Signed by wallet key')
        : el(
            'a',
            { href: explorer(payee.proof.returnSignature), target: '_blank', rel: 'noreferrer' },
            'Test returned',
          ),
    );
    if (payee.changeAllowed)
      actions.append(
        el('span', { class: 'aside' }, 'Change allowed, waiting for the supplier'),
        copyButton(() => location.origin + payee.link, 'Copy supplier link'),
      );
    else
      actions.append(
        el('button', { type: 'button', onclick: () => allowChange(payee) }, 'Allow wallet change'),
      );
  } else {
    actions.append(
      copyButton(() => location.origin + payee.link, 'Copy supplier link'),
      el('a', { href: payee.link, target: '_blank', rel: 'noreferrer' }, 'Open'),
    );
    if (payee.address && payee.status !== 'failed') {
      const probe = el(
        'button',
        { type: 'button', onclick: () => sendProbe(payee) },
        payee.status === 'probe_sent' ? 'Resend same test' : 'Send test payment',
      );
      probe.disabled = !ready;
      actions.append(probe);
    }
  }
  row.actions.replaceChildren(actions);
}

function chosen() {
  return [...known.entries()]
    .filter(([, row]) => row.amount.value.trim() !== '')
    .map(([id, row]) => ({
      id,
      invoice: row.invoice.value.trim(),
      amount: row.amount.value.trim(),
    }));
}
function update() {
  const picked = chosen();
  const values = picked.map((r) => decimalUnits(r.amount));
  total.textContent = values.some((v) => v === null || v <= 0n)
    ? 'Check amounts'
    : money(decimalAmount(values.reduce((sum, v) => sum + v, 0n))) + ' USDC';
  count.textContent = String(picked.length);
}
async function refresh() {
  try {
    const { payees } = await api('/api/payees');
    for (const payee of payees) paint(payee);
  } catch (error) {
    if (ready) say('error', error.message, error);
  }
}

const supplierAt = (address) =>
  [...known.values()].find((row) => row.payee.address === address)?.payee.name ?? null;

const CHAIN_WORDS = {
  arrived: ['On-chain: arrived, finalised', 'done'],
  'not-final-yet': ['On-chain: not final yet', 'pending'],
  'no-transaction-yet': ['On-chain: no transaction yet', 'pending'],
  'not-found': ['On-chain: not found in the batch transaction', 'failed'],
  'check-unavailable': ['On-chain: check unavailable', 'unknown'],
};
function chainLine(check) {
  if (!check) return '';
  const [label, tone] = CHAIN_WORDS[check.state] ?? ['On-chain: unknown', 'unknown'];
  const badge = el('span', { class: 'status', 'data-progress': tone }, label);
  return el(
    'small',
    {},
    badge,
    check.explorer
      ? el('a', { href: check.explorer, target: '_blank', rel: 'noreferrer' }, ' open')
      : '',
  );
}

function render(view) {
  trackRef.value = view.reference;
  const onChain = new Map((view.onChain || []).map((c) => [c.reference, c]));
  const recipients = view.detail?.recipients || [];
  result.hidden = false;
  result.replaceChildren(
    el('h2', {}, 'Run ' + view.reference),
    el('p', {}, 'Operation: ', statusBadge('intent', view.status)),
    el(
      'p',
      {},
      'Provider batch: ',
      view.detail?.batchStatus ? statusBadge('payout', view.detail.batchStatus) : 'Unknown',
    ),
    el(
      'ul',
      { class: 'outcomes' },
      ...recipients.map((r) =>
        el(
          'li',
          {},
          el(
            'span',
            {},
            'Invoice ' +
              r.reference +
              ' · ' +
              (supplierAt(r.destination) ?? 'Unknown supplier') +
              ' · ' +
              money(r.amount) +
              ' USDC',
          ),
          statusBadge('payout', r.status),
          el('small', { class: 'mono' }, r.destination + (r.error ? ' · ' + r.error : '')),
          chainLine(onChain.get(r.reference)),
        ),
      ),
    ),
    el(
      'p',
      { class: 'aside' },
      view.onChain
        ? 'Provider status is as SDP reports it. The on-chain line is read from the finalised transaction.'
        : 'Provider status is shown as reported. Check status to read the chain.',
    ),
    explorerReferences(view),
  );
  if (view.failure) result.append(el('p', { class: 'build-note' }, view.failure));
}

const addId = el('input', { placeholder: 'porto-textiles', autocomplete: 'off' });
const addName = el('input', { placeholder: 'Porto Textiles Lda', autocomplete: 'off' });
const addContact = el('input', { placeholder: 'accounts@porto.example', autocomplete: 'off' });
const addForm = el(
  'form',
  { class: 'add-payee', novalidate: '' },
  el('label', {}, 'Short ID', addId),
  el('label', {}, 'Name', addName),
  el('label', {}, 'Accounts email', addContact),
  el('button', { type: 'submit' }, 'Add supplier'),
);
addForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/payees', {
      id: addId.value.trim(),
      name: addName.value.trim(),
      contact: addContact.value.trim(),
    });
    for (const input of [addId, addName, addContact]) input.value = '';
    say('ok', 'Supplier added. Send them their link so they can set their own wallet address.');
    await refresh();
  } catch (error) {
    say('error', error.message, error);
  }
});

const form = el(
  'form',
  { class: 'ledger', novalidate: '' },
  el('div', { class: 'ledger-head' }, el('h2', {}, 'Suppliers and invoices')),
  el('label', { class: 'run-reference' }, 'Run reference', reference),
  el(
    'div',
    { class: 'table-wrap', tabindex: '0', 'aria-label': 'Supplier table' },
    el(
      'table',
      {},
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          ...['Supplier', 'Wallet', 'Wallet test', 'Invoice', 'Amount (USDC)', ''].map((v) =>
            el('th', { scope: 'col' }, v),
          ),
        ),
      ),
      rows,
    ),
  ),
  el(
    'p',
    { class: 'aside' },
    'Leave the amount empty to keep a supplier out of this run. A blank invoice number uses the supplier ID.',
  ),
  el('div', { class: 'actions' }, review),
);

const flow = workflow({
  slip,
  say,
  scope: 'desk',
  render,
  onLock: (locked) => {
    review.disabled = locked || !ready;
    reference.disabled = locked;
  },
});
form.addEventListener('input', () => {
  flow.invalidate();
  update();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ready) return;
  await flow.preview(
    '/api/payees/payout/preview',
    { reference: reference.value.trim(), recipients: chosen() },
    (p) => [
      ['Run', p.reference],
      ...p.recipients.map((r) => [
        'Invoice ' + r.reference,
        (r.supplier ?? 'Unknown supplier') +
          ' · ' +
          (r.destination ? short(r.destination) : 'no wallet') +
          ' · ' +
          money(r.amount) +
          ' USDC',
      ]),
      ...(p.total ? [['Total', money(p.total) + ' USDC']] : []),
      ...(p.available ? [['Wallet holds', money(p.available) + ' USDC']] : []),
    ],
    'Approve batch',
  );
});

$('desk').replaceChildren(
  el(
    'div',
    { class: 'payout-workspace' },
    el(
      'div',
      {},
      form,
      el('section', { class: 'card stack' }, el('h2', {}, 'Add a supplier'), addForm),
      result,
    ),
    el(
      'aside',
      { class: 'run-panel' },
      el(
        'section',
        { class: 'summary' },
        el('p', { class: 'eyebrow' }, 'Batch total'),
        total,
        el('p', {}, 'Invoices in this run ', count),
        el('p', { class: 'aside' }, 'Buyer wallet'),
        el('p', { class: 'mono' }, readiness?.wallet?.address || 'Not configured'),
        el(
          'p',
          { class: 'aside' },
          'Available: ' +
            (readiness?.wallet?.usdc ? money(readiness.wallet.usdc) + ' USDC' : 'Unknown'),
        ),
      ),
      slip,
      flow.recovery,
      el(
        'section',
        { class: 'card stack' },
        el('h2', {}, 'Track a run'),
        el('label', {}, 'Run reference', trackRef),
        el(
          'button',
          { type: 'button', onclick: () => flow.check('payout', trackRef.value.trim()) },
          'Check status',
        ),
      ),
    ),
  ),
);
flow.refresh();
await refresh();
update();
setInterval(refresh, 5000);
