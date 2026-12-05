# Verified payouts

**Alfrd Hackathon · Solana track (Money That Moves) · 5 December 2026**

A stablecoin payout desk on Solana devnet where nobody is paid until their wallet passes an automatic, two-way test payment. The payer adds people by name and never types an address. Each payee sets their own address, receives 0.01 test USDC and sends it back. The desk then checks on-chain that the return left that exact address before it lets them into a payout batch.

- **Video:** _link to be added_
- **Proof a judge can open:** [test payment to a payee](https://explorer.solana.com/tx/YP16r2PCHN92zb7wk4YsEEGayfEbgLC6vgV7cUKqYQJNexjf2asCHJ7izqXoYTbXiHz4tFLmvJJRYgKBu4SLZAQ?cluster=devnet), [the same payee returning it](https://explorer.solana.com/tx/8XSDaSBMCaywp2P8x1E7hQpBPTBJ7mEKywtD642BvF5vVTpnMbB7J28eo4XkTs8wJdgVxwjTigVAWJ9WhaMS2CX?cluster=devnet), and [a batch payout to three verified payees](https://explorer.solana.com/tx/2UGPeAa1yerwbVSzGSf3bduo54iTkD4KGHJTR8pANQbRtgWTjMp5bbpkkZirCxQrVGnp8qVWJGHH62H4vvdms122?cluster=devnet).

## The problem

A stablecoin payment sent to a wrong or poisoned address is gone for good. Today the usual safeguard is manual: the payer sends a small test amount, then waits for a "got it" in chat. Mainstream payout tools ask the payer to check the address by hand, and the platform this track runs on activates a recipient from a typed address.

This is not a new idea. Exchanges call it a Satoshi test, and compliance vendors sell wallet-ownership checks as an add-on. What we built is an open-source version that is **two-way, automatic and on by default**: no payee is payable until they pass.

**Why Solana:** on most chains a test payment takes minutes and costs a real fee, so it is kept for large transfers. On Solana it settles in about a second for a fraction of a cent, so every payee can take it.

**Why not a signed message?** A signature proves control of the key, but not that the wallet can receive the token, and some wallets cannot sign messages. A returned transfer proves both, and on Solana it is about as fast.

## How it works

1. The payer adds a payee by name and email. There is no address field on the payer's side.
2. The payee opens a private link and sets their own wallet address.
3. The payer approves a 0.01 test USDC payment to that address. This proves the wallet can receive USDC.
4. The payee sends it back. This proves they control the wallet.
5. The server reads the finalised return transaction and passes the payee only if all of these hold:
   - the payee's address signed it;
   - exactly 0.01 USDC left token accounts owned by that address;
   - exactly 0.01 USDC reached the payer;
   - the transaction is newer than the test payment, so an old one cannot be replayed.
6. Only payees with a live pass can be paid. A batch that includes anyone else is refused with a named reason, both when it is previewed and again when it is approved.
7. A pass lasts 30 days. Changing the address discards it and starts a new test. An address that starts and ends like another payee's address (the address-poisoning pattern) is refused for human review.
8. Re-running a batch with the same reference returns the original run and pays nobody twice.

Each failure has a name: `wrong_sender`, `wrong_recipient`, `wrong_amount`, `wrong_mint`, `not_token_transfer`, `tx_failed`, `expired`, `replayed` or `lookalike`.

## What we proved on devnet

All of this ran live on Solana devnet with test USDC on 5 December 2026:

- three payees passed the test; the first took about 8 seconds from approval to verified;
- a batch including a payee with no address was refused with the reason "has not set a wallet address";
- a batch to the three verified payees was paid and confirmed;
- approving the same batch again returned the original run and moved no funds;
- a payee who submitted another payee's return transaction failed with `wrong_sender`.

Provider status, on-chain success and payment attribution are different guarantees. The desk treats only a finalised transaction as proof.

## Built today, reused and mocked

**Built today**

- `examples/alfrd-kit/payees.ts`: payee records, state changes, the `payable()` rule, look-alike detection and the JSON store.
- `examples/alfrd-kit/verify.ts`: the verification flow, the desk's payout-by-name and an optional n8n webhook.
- `inspectReturn()` in `src/solana/transactions.ts`: the sender-side on-chain check.
- In `examples/alfrd-kit/operations.ts`: the rule that refuses any payout or transfer to an address without a live pass, plus the payee's return transfer.
- `templates/desk/` (payer desk) and `templates/payee/` (payee page).
- Offline tests in `tests/web/payees.test.ts`, `tests/web/verify.test.ts` and `tests/kit/inspect-return.test.ts`.

**Reused:** the [Alfrd Solana Kit](https://github.com/trilltino/alfrd-solana-kit) (MIT, commit `3521e9d`). It provides the Solana Developer Platform (SDP) client, transfer and batch payout calls, the preview-and-approve flow, the intent store with idempotent references, and the transaction inspector. Its guide is in [KIT.md](KIT.md).

**Mocked**

- The demo payees' wallets are sandbox wallets in our own SDP project, so the "send it back" button returns the payment through SDP on their behalf. A real payee would send it from their own wallet and paste the transaction signature; the page supports this, but we have not run it on devnet.
- Payee names and emails are made up. No email is sent; the payer copies the payee's link.
- Everything runs on devnet with test USDC. Payee records are a local JSON file.

**Not built:** the n8n workflow. The server can post each verdict to a webhook (`N8N_WEBHOOK_URL`), but no workflow is connected.

## Run it

Node 22.18 or newer, and a Sandbox API key from `platform-devnet.solana.com` with access to all wallets.

```sh
npm ci
cp .env.example .env                                   # then paste your key as SDP_API_KEY
npm run setup -- wallet privy payer --execute          # the paying wallet
npm run setup -- wallet privy payee-1 --execute        # a sandbox payee wallet for the demo
npm run setup -- check                                 # shows each wallet's custody ID and address
```

Fund the payer wallet's address with test USDC from `faucet.circle.com` (Solana Devnet). SDP covers transaction fees, so no SOL is needed. Put the payer's custody ID (it starts `cwlt_`) into `.env` as `SDP_WALLET_ID`, then:

```sh
npm run desk          # opens the payer desk at http://localhost:8787/template/desk/
```

Set `WEB_PORT` in `.env` if port 8787 is taken.

## Checks

```sh
npm run format:check
npm run typecheck
npm test
```

## Team

- _Name: what they did_
