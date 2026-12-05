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

async function sendProbe(payee) {
  say();
  try {
    const { preview: p, token } = await api('/api/payees/probe/preview', { id: payee.id });
    showSlip(slip, {
      title: token ? 'Test payment for ' + payee.name : 'Not sent',
      rows: [
        ['Payee', payee.name],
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
          say('ok', 'Test payment sent to ' + payee.name + '. They now send it back.');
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
    const amount = el('input', {
      class: 'amount',
      'aria-label': 'Amount for ' + payee.name,
      inputmode: 'decimal',
      placeholder: '0.00',
      autocomplete: 'off',
    });
    row = { amount, wallet: el('td'), state: el('td'), actions: el('td') };
    row.tr = el(
      'tr',
      {},
      el('td', {}, el('strong', {}, payee.name), el('small', { class: 'reason' }, payee.contact)),
      row.wallet,
      row.state,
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
      : el('span', { class: 'aside' }, 'Set by the payee'),
  );
  row.state.replaceChildren(
    badge(payee),
    payee.payable.ok ? '' : el('small', { class: 'reason' }, payee.payable.reason),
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
      el(
        'a',
        { href: explorer(payee.proof.returnSignature), target: '_blank', rel: 'noreferrer' },
        'Test returned',
      ),
    );
  } else {
    actions.append(
      copyButton(() => location.origin + payee.link, 'Copy payee link'),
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
    .map(([id, row]) => ({ id, amount: row.amount.value.trim() }));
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

function render(view) {
  trackRef.value = view.reference;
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
          el('span', {}, r.reference + ' · ' + money(r.amount) + ' USDC'),
          statusBadge('payout', r.status),
          el('small', { class: 'mono' }, r.destination + (r.error ? ' · ' + r.error : '')),
        ),
      ),
    ),
    el('p', { class: 'aside' }, 'Provider status is shown as reported. Open a link to check it.'),
    explorerReferences(view),
  );
  if (view.failure) result.append(el('p', { class: 'build-note' }, view.failure));
}

const addId = el('input', { placeholder: 'maria', autocomplete: 'off' });
const addName = el('input', { placeholder: 'Maria Silva', autocomplete: 'off' });
const addContact = el('input', { placeholder: 'maria@example.com', autocomplete: 'off' });
const addForm = el(
  'form',
  { class: 'add-payee', novalidate: '' },
  el('label', {}, 'Short ID', addId),
  el('label', {}, 'Name', addName),
  el('label', {}, 'Email', addContact),
  el('button', { type: 'submit' }, 'Add payee'),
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
    say('ok', 'Payee added. Send them their link so they can set their own address.');
    await refresh();
  } catch (error) {
    say('error', error.message, error);
  }
});

const form = el(
  'form',
  { class: 'ledger', novalidate: '' },
  el('div', { class: 'ledger-head' }, el('h2', {}, 'Payees')),
  el('label', { class: 'run-reference' }, 'Run reference', reference),
  el(
    'div',
    { class: 'table-wrap', tabindex: '0', 'aria-label': 'Payee table' },
    el(
      'table',
      {},
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          ...['Payee', 'Wallet', 'Wallet test', 'Amount (USDC)', ''].map((v) =>
            el('th', { scope: 'col' }, v),
          ),
        ),
      ),
      rows,
    ),
  ),
  el('p', { class: 'aside' }, 'Leave the amount empty to keep someone out of this run.'),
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
  const names = new Map([...known.values()].map((row) => [row.payee.id, row.payee.name]));
  await flow.preview(
    '/api/payees/payout/preview',
    { reference: reference.value.trim(), recipients: chosen() },
    (p) => [
      ['Run', p.reference],
      ...p.recipients.map((r) => [
        names.get(r.reference) ?? r.reference,
        (r.destination ? short(r.destination) : 'No address') + ' · ' + money(r.amount) + ' USDC',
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
      el('section', { class: 'card stack' }, el('h2', {}, 'Add a payee'), addForm),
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
        el('p', {}, 'Payees in this run ', count),
        el('p', { class: 'aside' }, 'Paying wallet'),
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
