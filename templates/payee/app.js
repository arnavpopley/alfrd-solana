import { $, api, el, money, say as sayIn } from '../shared/kit.js';

const token = new URLSearchParams(location.search).get('t') ?? '';
const say = (kind, message, details) => sayIn($('notice'), kind, message, details);
const explorer = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
const page = $('page');
let current = null;
let returnTo = null;
let challenge = null;
let probeAmount = '0.01';
let returning = null;
let timer = null;

const step = (label, done, active) =>
  el(
    'li',
    {},
    el('span', {}, label),
    el(
      'span',
      { class: 'status', 'data-progress': done ? 'done' : active ? 'pending' : 'unknown' },
      done ? 'Done' : active ? 'Now' : 'Later',
    ),
  );

function addressForm(label) {
  const input = el('input', {
    placeholder: 'Your Solana wallet address',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Wallet address',
  });
  const form = el(
    'form',
    { class: 'stack', novalidate: '' },
    el('label', {}, 'Wallet address', input),
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'primary' }, label)),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const out = await api('/api/payee/address', { token, address: input.value.trim() });
      returning = null;
      say('ok', 'Address saved. Your customer will now send a test payment.');
      show(out.payee);
    } catch (error) {
      say('error', error.message, error);
    }
  });
  return form;
}

async function giveBack(signature) {
  clearTimeout(timer);
  returning = { signature: signature ?? returning?.signature ?? null, message: 'Checking…' };
  show(current);
  try {
    const out = await api('/api/payee/return', {
      token,
      ...(returning.signature ? { signature: returning.signature } : {}),
    });
    if (out.state === 'waiting') {
      returning = {
        signature: out.returnSignature ?? returning.signature,
        message: out.message + ' This takes up to half a minute.',
      };
      show(out.payee);
      timer = setTimeout(() => giveBack(), 4000);
      return;
    }
    returning = null;
    say();
    show(out.payee);
  } catch (error) {
    returning = null;
    say('error', error.message, error);
    show(current);
  }
}

function show(payee) {
  current = payee;
  $('title').textContent =
    payee.status === 'verified' ? 'Your wallet is verified' : 'Prove your wallet, ' + payee.name;
  const steps = el(
    'ol',
    { class: 'steps' },
    step('1. Set your wallet address', Boolean(payee.address), !payee.address),
    step(
      '2. Receive a ' + money(probeAmount) + ' USDC test payment',
      payee.status === 'probe_sent' || payee.status === 'verified',
      Boolean(payee.address) && payee.status === 'unverified',
    ),
    step('3. Send it back', payee.status === 'verified', payee.status === 'probe_sent'),
  );
  const panel = el('section', { class: 'panel' });
  if (payee.status === 'verified' && payee.proof) {
    panel.classList.add('verified');
    panel.append(
      el('h2', {}, 'Verified'),
      el('p', { class: 'mono' }, payee.address),
      el(
        'p',
        {},
        payee.proof.method === 'signed-message'
          ? 'This wallet received the test payment, and its key signed a message naming that payment:'
          : 'This wallet received the test payment and sent it back. Anyone can check both:',
      ),
      el(
        'ul',
        { class: 'proof' },
        ...(payee.proof.probeSignature
          ? [
              el(
                'li',
                {},
                el(
                  'a',
                  {
                    href: explorer(payee.proof.probeSignature),
                    target: '_blank',
                    rel: 'noreferrer',
                  },
                  'Test payment sent to you',
                ),
              ),
            ]
          : []),
        el(
          'li',
          {},
          payee.proof.method === 'signed-message'
            ? 'You proved control by signing a message with this wallet’s key.'
            : el(
                'a',
                {
                  href: explorer(payee.proof.returnSignature),
                  target: '_blank',
                  rel: 'noreferrer',
                },
                'Test payment returned by you',
              ),
        ),
      ),
      el(
        'p',
        { class: 'aside' },
        'Valid until ' +
          new Date(payee.proof.expiresAt).toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }) +
          '.',
      ),
    );
  } else if (payee.status === 'probe_sent') {
    const paste = el('input', {
      placeholder: 'Transaction signature',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Transaction signature',
    });
    const back = el(
      'button',
      { type: 'button', class: 'primary', onclick: () => giveBack() },
      'Send it back',
    );
    const check = el(
      'button',
      { type: 'button', onclick: () => giveBack(paste.value.trim()) },
      'Check my return',
    );
    back.disabled = check.disabled = returning !== null;
    panel.append(
      el('h2', {}, 'Send the test payment back'),
      el('p', { class: 'mono' }, payee.address),
      el(
        'p',
        {},
        'We sent ' + money(probeAmount) + ' USDC to this wallet. Send exactly that back.',
      ),
      el('div', { class: 'actions' }, back),
      returning ? el('p', { class: 'aside' }, returning.message) : '',
      el(
        'details',
        {},
        el('summary', {}, 'Using your own wallet app?'),
        el(
          'p',
          {},
          'Send exactly ' + money(probeAmount) + ' USDC from your wallet to the address below.',
        ),
        el('p', { class: 'mono' }, returnTo ?? ''),
        el('p', {}, 'Then paste the transaction signature here.'),
        el('label', {}, 'Transaction signature', paste),
        el('div', { class: 'actions' }, check),
      ),
      signBox(),
    );
  } else if (payee.address && payee.status === 'unverified') {
    panel.append(
      el('h2', {}, 'Waiting for the test payment'),
      el('p', { class: 'mono' }, payee.address),
      el('p', {}, 'Your customer approves a ' + money(probeAmount) + ' USDC test payment next.'),
      el('p', { class: 'aside' }, 'This page updates by itself.'),
    );
  } else {
    if (payee.status === 'failed' && payee.failure)
      panel.append(
        el('h2', {}, 'The wallet test failed'),
        el('p', { class: 'build-note' }, payee.failure.reason),
        el('p', {}, 'Set your address again to start a new test.'),
      );
    else panel.append(el('h2', {}, 'Where should you be paid?'));
    panel.append(addressForm('Save address'));
  }
  const change = payee.locked
    ? el(
        'p',
        { class: 'aside' },
        'This wallet is locked because it passed its test. To change it, ask your customer to allow a change; they will confirm it with you first.',
      )
    : payee.address && payee.status !== 'failed'
      ? el(
          'details',
          {},
          el('summary', {}, 'Change my address'),
          el('p', { class: 'aside' }, 'A new address always needs a new test.'),
          addressForm('Save new address'),
        )
      : '';
  page.replaceChildren(steps, panel, change || '', fundsBox());
}

// A wallet with no SOL cannot pay the fee to send the test back; signing costs nothing.
function signBox() {
  if (!challenge) return '';
  const pasted = el('input', {
    placeholder: 'Message signature',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Message signature',
  });
  const note = el('div', { 'aria-live': 'polite' });
  const submit = el('button', { type: 'button' }, 'Check my signature');
  submit.addEventListener('click', async () => {
    submit.disabled = true;
    try {
      const out = await api('/api/payee/sign', { token, signature: pasted.value.trim() });
      if (out.state === 'waiting') {
        note.replaceChildren(el('p', { class: 'aside' }, out.message));
        submit.disabled = false;
        return;
      }
      say();
      show(out.payee);
    } catch (error) {
      note.replaceChildren(el('p', { class: 'build-note' }, error.message));
      submit.disabled = false;
    }
  });
  return el(
    'details',
    {},
    el('summary', {}, 'No SOL for the network fee? Sign a message instead'),
    el(
      'p',
      {},
      'In your wallet app, use “Sign message” with this wallet and sign exactly this text. It costs nothing and moves no funds.',
    ),
    el('p', { class: 'mono' }, challenge),
    el('label', {}, 'Signature', pasted),
    el('div', { class: 'actions' }, submit),
    note,
  );
}

// The buyer's balance is public on-chain; this is a convenience, not a guarantee.
function fundsBox() {
  const amount = el('input', {
    inputmode: 'decimal',
    placeholder: '0.00',
    autocomplete: 'off',
    'aria-label': 'Amount you are owed',
  });
  const answer = el('div', { 'aria-live': 'polite' });
  const form = el(
    'form',
    { class: 'stack', novalidate: '' },
    el('label', {}, 'Amount you are owed (USDC)', amount),
    el('div', { class: 'actions' }, el('button', { type: 'submit' }, 'Check')),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const out = await api(
        '/api/payee/funds?t=' +
          encodeURIComponent(token) +
          '&amount=' +
          encodeURIComponent(amount.value.trim()),
      );
      answer.replaceChildren(
        el(
          'p',
          {},
          el(
            'span',
            { class: 'status', 'data-progress': out.covers ? 'done' : 'failed' },
            out.covers ? 'Covers this payment: yes' : 'Covers this payment: no',
          ),
          ' as of ' + new Date(out.asOf).toLocaleTimeString(),
        ),
        el(
          'p',
          {},
          el(
            'a',
            {
              href: 'https://explorer.solana.com/address/' + out.buyer + '?cluster=devnet',
              target: '_blank',
              rel: 'noreferrer',
            },
            'Check the buyer’s wallet yourself',
          ),
        ),
      );
    } catch (error) {
      answer.replaceChildren(el('p', { class: 'build-note' }, error.message));
    }
  });
  return el(
    'section',
    { class: 'panel' },
    el('h2', {}, 'Can your customer pay?'),
    el('p', {}, 'Check whether the buyer’s wallet holds enough test USDC for your invoice.'),
    form,
    answer,
    el(
      'p',
      { class: 'aside' },
      'This is the balance at one moment, not a guarantee: the buyer can still move the money.',
    ),
  );
}

async function load() {
  const out = await api('/api/payee?t=' + encodeURIComponent(token));
  returnTo = out.returnTo;
  challenge = out.challenge;
  probeAmount = out.probeAmount;
  return out.payee;
}
async function poll() {
  if (returning === null && current && current.status !== 'verified') {
    try {
      const payee = await load();
      const editing = page.contains(document.activeElement) && document.activeElement.value;
      if (payee.status !== current.status && !editing) show(payee);
    } catch {
      /* The next poll tries again. */
    }
  }
  setTimeout(poll, 4000);
}

try {
  show(await load());
  poll();
} catch (error) {
  $('lede').hidden = true;
  say('error', error.message, error);
}
