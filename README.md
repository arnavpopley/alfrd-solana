# Janus

Pay overseas suppliers in stablecoins, but only to a wallet that has sent a test payment back.

Janus is the Roman god of gates, with one face looking out and one looking back. Here the gate stands in front of every supplier payment and checks both ways: a test payment goes out, the supplier sends it back (the boomerang below), and no invoice passes until the return checks out on-chain. Security is the product. The private parts are small and specific: each supplier's link opens only its own record, a supplier asking whether the buyer can pay gets yes or no but never the balance, and API keys and signing stay on the buyer's server. The payments themselves are public on Solana; Janus does not hide them.

![The buyer sends a 0.01 USDC test payment to the supplier's wallet; the supplier sends it back, signed by its own key; only then is the invoice paid.](templates/shared/boomerang.svg)

**Team qs2 · Alfrd Hackathon · Solana track (Money That Moves) · 5 December 2026**

For a buyer paying overseas suppliers in stablecoins: a supplier's wallet must pass an automatic, two-way test payment (a Satoshi test) before any invoice is paid to it. The buyer adds suppliers by name and never types an address. Each supplier sets their own wallet, receives 0.01 test USDC and sends it back, and the desk checks on-chain that the return left that exact address before it pays any invoice to it.

- **Video:** _link to be added_
- **Proof a judge can open** (Solana devnet, token: test USDC, mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`):
  - [Test payment to a supplier](https://explorer.solana.com/tx/YP16r2PCHN92zb7wk4YsEEGayfEbgLC6vgV7cUKqYQJNexjf2asCHJ7izqXoYTbXiHz4tFLmvJJRYgKBu4SLZAQ?cluster=devnet): expect 0.01 USDC from the buyer `D9Mqw7a2…6yoHP` to the supplier `DBwH56dr…2GkEreSK`.
  - [The supplier returning it](https://explorer.solana.com/tx/8XSDaSBMCaywp2P8x1E7hQpBPTBJ7mEKywtD642BvF5vVTpnMbB7J28eo4XkTs8wJdgVxwjTigVAWJ9WhaMS2CX?cluster=devnet): expect 0.01 USDC from `DBwH56dr…2GkEreSK`, signed by it, back to the buyer.
  - [A batch payout to three verified suppliers](https://explorer.solana.com/tx/2UGPeAa1yerwbVSzGSf3bduo54iTkD4KGHJTR8pANQbRtgWTjMp5bbpkkZirCxQrVGnp8qVWJGHH62H4vvdms122?cluster=devnet): expect 0.10 USDC to each of three supplier wallets.
  - Test SOL only covers fees, and SDP sponsored them in our runs. Both tokens are free devnet tokens.

## The problem

A stablecoin payment cannot be recalled, and nothing checks a wallet address against the supplier it is meant for. A fake "we have changed our payment details" message is enough to redirect an invoice payment for good. Mainstream payout tools ask the buyer to check the address by hand, and the starter kit for this track activates a recipient from a typed address.

## The claim

The Satoshi test replaces the manual supplier-detail check: the call-back or bank confirmation letter a finance team uses before paying a new or changed supplier account. That check exists to stop invoice-redirection fraud, which is what this product stops.

The technique itself exists: exchanges use it for withdrawals, and compliance vendors sell it. What is different here is that it sits in front of ordinary supplier payments, runs automatically in both directions, and is on by default.

What the test proves is that the wallet can receive USDC and is controlled by whoever holds the supplier's private link. The buyer must send that link to a contact already on file, the same rule a call-back follows: use the number you had before the change, not the one in the email. A "we have changed our payment details" message cannot redirect a payment by itself. Once a wallet passes, it is locked: even someone holding the supplier's link cannot replace it. Only the buyer can allow a change, from the desk, after confirming it with the supplier on a contact already on file. The new wallet then has to pass its own test, and the desk keeps showing which wallet it replaced.

It is not a letter of credit or a line of credit. A Satoshi test guarantees no payment, no funds and no delivery; it only proves that a wallet can receive USDC and is controlled by the supplier who named it.

**Why Solana:** on most chains a test payment takes minutes and costs a real fee, so it is kept for large transfers. On Solana it settles in about a second for a fraction of a cent, so every payee can take it.

**Why a returned payment first, and a signed message only as the fallback?** A signature proves control of the key, but not that the wallet can receive and send the token, and some wallets cannot sign messages. A returned transfer proves both, and on Solana it is about as fast. A supplier whose wallet holds no SOL for the fee signs instead; its test payment must still have arrived on-chain.

## How it works

1. The buyer adds a supplier by name and accounts email. There is no address field on the buyer's side.
2. The supplier opens a private link and sets their own wallet address.
3. The buyer approves a 0.01 test USDC payment to that address. This proves the wallet can receive USDC.
4. The supplier sends it back. This proves they control the wallet. A new wallet often holds USDC but no SOL, so it cannot pay the fee to send anything. Such a supplier can instead sign a challenge with the wallet's key ("Sign message" in Phantom or Solflare), which costs nothing. The challenge names this attempt's test payment, so a signature from another attempt, another buyer or another key is refused.
5. The server reads the finalised return transaction and passes the supplier only if all of these hold:
   - the supplier's address signed it;
   - exactly 0.01 USDC left token accounts owned by that address;
   - exactly 0.01 USDC reached the buyer;
   - the transaction is newer than the test payment, so an old one cannot be replayed.
6. The buyer pays invoices, not addresses: each row is a supplier, an invoice number and an amount. An invoice to a supplier without a live pass is blocked with a reason, for example "Invoice INV-1042 to Monterrey Fittings SA de CV is blocked: the supplier has not set a wallet address." The check runs when the batch is previewed and again when it is approved.
7. A pass lasts 30 days. A verified wallet is locked: the supplier's page refuses a new address until the buyer clicks **Allow wallet change** on the desk. That unlock covers one change. The change discards the pass, starts a new test, flags the row in red ("Wallet changed from …") and sends a `payee.wallet_changed` event to the optional webhook. An address that starts and ends like another supplier's address (the address-poisoning pattern) is refused for human review.
8. Re-running a batch with the same reference returns the original run and pays nobody twice. An invoice number already paid to a supplier in any earlier run is refused in a new one, for example "Invoice INV-2001 to Lagos Leatherworks Ltd was already paid in run engineering-001"; if the earlier run's outcome is unknown, the desk asks you to check that run first.
   Checking a run's status reads each invoice's credit from the finalised chain record, next to SDP's own status. On devnet the chain showed both invoices of a run as arrived and finalised while SDP still reported the batch as processing.
   Before every payout, and when a test is judged, the desk also reads the supplier's USDC token accounts on-chain. If another address holds a token approval (a delegate, which is what a wallet drainer asks for) the supplier fails with `delegated`, because passing the test proves control of the key, not that nobody else can move the funds. A frozen account fails with `frozen`. If the check cannot run, the invoice is blocked rather than paid.
9. The supplier can check that the buyer's wallet covers what they are owed: a yes or no with the time it was checked, and a link to the buyer's wallet in the explorer. It is a balance at one moment, not a guarantee, because the buyer can still move the money.

Each failure has a name: `wrong_sender`, `wrong_recipient`, `wrong_amount`, `wrong_mint`, `not_token_transfer`, `tx_failed`, `expired`, `replayed`, `delegated`, `frozen` or `lookalike`.

## Check a proof yourself

Anyone can recheck a supplier's proof from the public chain, without our server or an SDP key:

```sh
npm ci
npm run proof -- YP16r2PCHN92zb7wk4YsEEGayfEbgLC6vgV7cUKqYQJNexjf2asCHJ7izqXoYTbXiHz4tFLmvJJRYgKBu4SLZAQ \
  8XSDaSBMCaywp2P8x1E7hQpBPTBJ7mEKywtD642BvF5vVTpnMbB7J28eo4XkTs8wJdgVxwjTigVAWJ9WhaMS2CX \
  D9Mqw7a28CBP9bfNVDGSHcZJdoK1BjBEoghGPAc6yoHP DBwH56drgaQvStHfkzBM9PGJivgvdJSND1kc2GkEreSK
```

For a supplier who signed the challenge instead of returning the payment:

```sh
npm run proof -- --signed 5uTfxARaw1Mb4bh4xcps7xXQXGzVb3pEVqNdMVSwc8tGH83QaFJsTQfAMuptcLm3xBAZNwTrbdztnxdC3piKaBP3 \
  2pdsSX2J4AinZ4CFAz4XP2BP1DkEk5SYMWCzYU28RYDdtvNcQKjZPrHZXQibjfKv8nYDFrB7doAyrkf6Qxk9R3LB \
  D9Mqw7a28CBP9bfNVDGSHcZJdoK1BjBEoghGPAc6yoHP GD3RmFUWpRfZMq1AcjmL28NZuJ9fqSPJQTRbe25RPVa5
```

The arguments are the test payment, the return (or the message signature), the buyer's address and the supplier's address. It reads both transactions at `finalized` from public devnet and passes only if each leg moved exactly 0.01 test USDC between those two wallets, was signed by its sender, and the return came after the test payment. Give it any other supplier address and it fails.

## What we proved on devnet

All of this ran live on Solana devnet with test USDC on 5 December 2026:

- three suppliers passed the test; the first took about 8 seconds from approval to verified;
- a batch including a supplier with no address was refused with the reason "has not set a wallet address";
- a batch to the three verified suppliers was paid and confirmed;
- approving the same batch again returned the original run and moved no funds;
- a supplier who submitted another supplier's return transaction failed with `wrong_sender`.
- a later batch of two invoices arrived on-chain within five seconds, and paying one of those invoices again in a new run was refused;
- a supplier whose wallet is a plain key outside SDP, holding no SOL, received the test payment, proved control by signing the challenge on its page, and was then paid invoice `INV-3001`, which arrived on-chain;
- a supplier with its own outside wallet (Antofagasta Mining Supplies, `5pjtoUzj…uqsBCCw`) received the [test payment](https://explorer.solana.com/tx/2q6jSHkpbYQRLVU96iwLCYPgt5jTcKJM6GUqf4pKw3M9oGATwzMziQwUPgFoHQTZ1s3FwGsqVoQgi3hsn3tL4C9Z?cluster=devnet) (expect 0.01 USDC from the buyer), [sent it back](https://explorer.solana.com/tx/biftJS1TTCT6an3eHAvMYWKh296BG5AUH1Kk4PvL5jrAVrHvJ4qjmVUJ8QXD1DKVSjggXemYMLtt4fVLw4BbAXb?cluster=devnet) signed and fee-paid by its own key (expect 0.01 USDC back to the buyer), pasted that transaction on its page and passed; invoice `INV-3101` was then [paid](https://explorer.solana.com/tx/2Txf8dYQwxe12PsaMzAG2CZdeMnpPWFQuhyoekq4MXpVDxubMYEpdXE39ae5WPKQGR41Q3brmhwD3ZgMTTfXKzEc?cluster=devnet) (expect 0.02 USDC to it) and arrived on-chain;
- that supplier's key then [approved a delegate](https://explorer.solana.com/tx/2fv8rfu3vSXrJ5TQXRCPvJQnjggBnp9E2FXznYyJQJh5XuJxzE9Np4MXUx9NoszsCU25D7HRyd8scEe52gP92L47?cluster=devnet) on its USDC account, as a wallet drainer would ask it to. The next invoice, `INV-3102`, was refused before any approval was offered: "Another address (9txBq3U9…) is approved to move USDC out of this wallet." After the key [revoked the approval](https://explorer.solana.com/tx/2sWnktzftFB76g5WchEPzy6gJnxMGKK2imcsfs5RNVVkws4HyzTtDWwK45bT5ASEwQoFd7owjYQEjNc3GK44j3zy?cluster=devnet), the same invoice could be approved again (it was not paid);
- a full rehearsal through the browser: a supplier set their wallet, the buyer approved the test, the supplier sent it back, two invoices were paid, and the same batch run again was refused as already existing.

Provider status, on-chain success and payment attribution are different guarantees. The desk treats only a finalised transaction as proof.

## Built today, reused and mocked

**Built today**

- `examples/alfrd-kit/payees.ts`: payee records, state changes, the `payable()` rule, look-alike detection and the JSON store.
- `examples/alfrd-kit/verify.ts`: the verification flow, paying invoices by supplier, the supplier's funds check and an optional n8n webhook.
- `inspectReturn()` in `src/solana/transactions.ts`: the sender-side on-chain check.
- `src/solana/proof.ts` and `npm run proof`: the public proof checker.
- `src/solana/accounts.ts`: the token-delegate and frozen-account check.
- `src/solana/message.ts`: the ed25519 challenge signature check for wallets without SOL.
- In `examples/alfrd-kit/operations.ts`: the rule that refuses any payout or transfer to an address without a live pass, plus the payee's return transfer.
- `templates/desk/` (the buyer's desk) and `templates/payee/` (the supplier's page).
- Offline tests in `tests/web/payees.test.ts`, `tests/web/verify.test.ts`, `tests/kit/inspect-return.test.ts` and `tests/kit/proof.test.ts`.

**Reused:** the [Alfrd Solana Kit](https://github.com/trilltino/alfrd-solana-kit) (MIT, commit `3521e9d`). It provides the Solana Developer Platform (SDP) client, transfer and batch payout calls, the preview-and-approve flow, the intent store with idempotent references, and the transaction inspector. Its guide is in [KIT.md](KIT.md).

**Mocked**

- Four demo suppliers' wallets are sandbox wallets in our own SDP project, so the "send it back" button returns the payment through SDP on their behalf. One supplier, Valparaiso Copper, has a plain key held outside SDP; it proved control by signing the challenge, with the signature made by a script standing in for a wallet app. A sixth, Antofagasta Mining Supplies, has its own outside key with test SOL for fees; it returned the test payment from that key and the desk judged the pasted transaction. The keys of both outside suppliers are held by our scripts, standing in for wallet apps.
- The suppliers, their emails and the invoice numbers are invented. No email is sent; the buyer copies the supplier's link.
- Everything runs on devnet with test USDC. Supplier records are a local JSON file.

**n8n (side challenge):** with `N8N_WEBHOOK_URL` set, the desk posts `payee.verified`, `payee.failed` (with the failure code), `payee.wallet_changed` (with the replaced wallet) and `batch.previewed` (with any refused invoices) to an n8n workflow. A post never blocks or delays a payment, and the desk logs it if the webhook does not answer. On 5 December a refused batch (`n8n-check-001`: invoice `INV-4002` to Izmir Cotton Mills blocked) reached our workflow.

## Next step after the hackathon

Locking funds and releasing them on delivery is the real analogue of a letter of credit. The kit has no escrow, so that is the next step, not part of today's build.

## Run it

Node 22.18 or newer, and a Sandbox API key from `platform-devnet.solana.com` with access to all wallets.

```sh
npm ci
cp .env.example .env                                   # then paste your key as SDP_API_KEY
npm run setup -- wallet privy payer --execute          # the buyer's wallet
npm run setup -- wallet privy payee-1 --execute        # a sandbox supplier wallet for the demo
npm run setup -- check                                 # shows each wallet's custody ID and address
```

Fund the buyer wallet's address with test USDC from `faucet.circle.com` (Solana Devnet). SDP covers transaction fees, so no SOL is needed. Put the buyer wallet's custody ID (it starts `cwlt_`) into `.env` as `SDP_WALLET_ID`, then:

```sh
npm run desk          # opens the buyer's desk at http://localhost:8787/template/desk/
```

Set `WEB_PORT` in `.env` if port 8787 is taken.

## Checks

```sh
npm run format:check
npm run typecheck
npm test
```
