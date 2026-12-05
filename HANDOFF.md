# Handoff: verified payouts

Read this first. It is the full context for continuing the build. Delete it before submitting, or fold the useful parts into the README.

## Deadline and rules

- **Submit by 15:00 London time, Saturday 5 December 2026**, in BuilderBase. One teammate submits. Saved drafts do not count.
- **Stop building at 14:15.** Record the video, then submit by 14:45.
- **Deliverables:** a demo video of at most two minutes (Loom or unlisted YouTube), a public repo with a README, and a confirmed devnet transaction signature a judge can open in an explorer.
- **Open question for a Superteam mentor:** the Superteam listing also names a three-minute pitch video (problem, solution, demo, team, roadmap). The handbook does not. Ask whether it is due by 15:00.
- **Team:** at least three people. Credit each teammate with one line in the README.
- **Hackathon rules that bite:**
  - No code from an earlier finance project, including your own.
  - Narrate the video yourselves. AI narration is not allowed.
  - Label anything mocked. The README must say what was built today, what was reused, and what is mocked.
  - Devnet and test funds only. Keep keys out of the repo and the recording.
- **Repo rules** are in `AGENTS.md` and `CLAUDE.md`. The ones that matter most: never open, print or search `.env`; preview before any `--execute`; never send a replacement payment while an outcome is unknown; run `npm run format:check`, `npm run typecheck`, `npm test` before each push; run `npm run build:web` after changing source that a code view quotes.

## The product

**One line:** a stablecoin payout desk on Solana where nobody is paid until their wallet passes an automatic, two-way test payment (a Satoshi test).

**Flow:**

1. The payer adds a payee by name and contact. There is no address field on the payer's side.
2. The payee opens a private link and sets their own wallet address.
3. The system sends a 0.01 test-USDC probe. This proves the wallet can receive the token.
4. The payee sends the probe back from that address. This proves they control it.
5. The system checks on-chain that the return left that exact address, then marks the payee verified, or records a named failure.
6. Only verified payees can go into a payout batch. The payer previews, approves, and pays. A re-run pays nobody twice.
7. A pass expires after 30 days. Any address change discards the pass and starts a new test.
8. n8n logs each proof to a sheet and messages the approver (Flow State side challenge).

**Three things that must be visibly right in the video:**

1. Nothing unverified is ever paid.
2. The proof is checkable on-chain by someone else.
3. Nothing is ever paid twice, including on a retry.

## What to claim, and what not to

This is not a new technique. Exchanges call it a Satoshi test, compliance vendors sell it, and at least one payouts product offers ownership verification as an add-on. Say that first; a judge who recognises it will otherwise mark it down.

**The defensible claim:** specialists sell this as an add-on, mainstream payout tools tell the payer to check the address by hand, and the platform this track runs on activates a recipient from a typed address. This is the open-source check for it: two-way, automatic, and on by default.

**Do not say:** "nothing like this exists", "quantum-safe", or "first".

**Why Solana:** a test payment on other chains takes minutes and costs a real fee, so it is reserved for large transfers. On Solana it is about a second and a fraction of a cent, so it can run for every payee.

**Judge question to prepare for:** "Why not have them sign a message, which is free?" A signature proves control but not that the wallet can receive the token, and some wallets cannot sign messages. On Solana the transfer is about as fast as a signature, so you get both proofs.

**Still unverified:** whether SDP itself has an ownership check somewhere outside the kit. Ask a mentor. If it does, drop that part of the claim.

## Status (13:10)

The locked positioning in `PITCH.md` supersedes the claims below. Everything in its B2B list is built, plus `npm run proof` (a public proof checker) and a token-delegate check. The video script and shot list are in `VIDEO.md`.

**Devnet state:** the buyer wallet is `cwlt_92927e19-395a-41cf-bc1d-1ee9e9a6fd34`, holding about 19.59 test USDC. Porto Textiles, Lagos Leatherworks and Hai Phong Ceramics are verified. Monterrey Fittings has no wallet yet; verify it live in the video with sandbox wallet `7DJsuj61nds9KcZ2ojGtktD5hd7C7AKKAom92L1Nep5c`. Izmir Cotton Mills failed with `wrong_sender`. Run references `trial-001` and `rehearsal-001` are used, so record with `run-001`. Supplier records live in `runs/` on the laptop that ran the demo.

**Not done:** the n8n workflow (the webhook hook exists) and the video.

**Learned:** SDP sponsors fees, so no wallet needs SOL. The devnet RPC airdrop is closed.

The section below is the original plan, kept for reference.

## Remaining work

### Piece 3: sender check (do this before piece 2)

Add `inspectReturn(sig, { from, to, amount }, fetcher)` to `src/solana/transactions.ts`, next to `inspectTransaction`. The kit's checker confirms the recipient's credit but states that a match is not proof of who paid. This adds the sender side.

Pass only if all of these hold:

- The transaction succeeded.
- The USDC balance owned by `from` fell by exactly `amount` (use `preTokenBalances` and `postTokenBalances`, matching on `owner` and `USDC_MINT`).
- The USDC balance owned by `to` rose by exactly `amount`.
- `from` is in `accountKeys` with `signer: true`.

Return the same shape as `inspectTransaction`: `matchesExpected` plus a `rejections` list. Add the code `wrong_sender`. The codes should line up with `FAILURE_CODES` in `payees.ts`. Test it offline with an injected fetch, as `tests/kit/inspect.test.ts` does.

Note: `inspectTransaction` reads at `finalized` commitment, which can take 15 to 30 seconds on devnet. Keep `finalized` as the proof, and show a "waiting for finality" state rather than lowering the commitment silently.

### Piece 2: verify flow

Add routes in `examples/alfrd-kit/handler.ts`. Note that the router strips the query string, POSTs must be same-origin JSON, and the content security policy forbids inline scripts.

- `GET /api/payees`: desk list, using `deskView`.
- `POST /api/payees`: create from `{ id, name, contact }`.
- `GET /api/payee?t=TOKEN`: the payee's own view, using `payeeView`. Never return the contact or the token.
- `POST /api/payee/address`: `{ token, address }`. Apply `withAddress`, passing the other payees' addresses.
- **Probe:** send through the existing transfer path in `operations.ts` (preview, token, execute) so it inherits the intent store, idempotency, and the policy check. Use `probeReference(payee)` as the reference and `PROBE_AMOUNT` as the amount. The kit requires operator approval for anything that moves funds, so trigger it from a button on the payer's desk, not automatically. Then apply `withProbe`.
- `POST /api/payee/return`: `{ token, signature? }`.
  - **Demo path:** if the payee's address is one of the project's own SDP wallets (look it up with `wallets(client)`), send the return from that wallet with `sendPayment`, using the reference `return-<payee id>-<attempt>`.
  - **External path:** accept a pasted transaction signature from the payee's own wallet.
  - Either way, run `inspectReturn` and apply `withVerdict`.

### Piece 4: policy rule, payee page, and desk

- **Policy:** in `operations.ts`, the payout preview and the payout run must both refuse any recipient whose address does not belong to a payee for whom `payable()` is true. Show the reason from `payable()` in the preview notes. The demo policy hook is `examples/alfrd-kit/policy.ts`.
- **Payee page:** a new `templates/payee/` (index.html, app.js, styles.css), registered in `TEMPLATE_FILES` in `handler.ts`. One input for the address, a status line, a "send it back" button, and the two explorer links once verified. `deskView` already builds the link `/template/payee/?t=TOKEN`.
- **Payer desk:** adapt `templates/payouts/` to list payees by name with a verified badge, an "approve test payment" button, and amounts per payee. Remove the address inputs.

### Piece 5: n8n (only if the core works by 13:30)

Read `N8N_WEBHOOK_URL` from the environment. Never commit it. After each event, POST this JSON with a three-second timeout. A failed POST must be logged and must never block a payment.

```json
{
  "event": "payee.verified",
  "payee": { "id": "maria", "name": "Maria Silva", "address": "…" },
  "proof": {
    "probe": "https://explorer.solana.com/tx/…",
    "return": "https://explorer.solana.com/tx/…"
  },
  "at": "2026-12-05T12:30:00.000Z"
}
```

Other events: `payee.failed` (add a `reason` field) and `batch.previewed`.

The n8n workflow: Webhook trigger, then append a row to a sheet, then message the approver. In the video, show one run in n8n's execution history and the point where a person approves in the desk. ElevenLabs was considered and dropped: a useful voice agent needs a public tunnel to the local server.

## Setup on the laptop

1. Clone this repo and run `npm ci`. Node 22.18 or newer.
2. The owner creates an API key at `platform-devnet.solana.com` (Sandbox, access to **all wallets**) and pastes it into `.env` as `SDP_API_KEY` themselves. `cp .env.example .env` first.
3. Preview, then create the payer wallet: `npm run setup -- wallet privy payer --execute`.
4. Preview, then create a payee wallet: `npm run setup -- wallet privy payee-1 --execute`.
5. `npm run setup -- check` prints each wallet's custody ID and address.
6. The owner funds the payer wallet: test USDC from `faucet.circle.com` (network Solana Devnet) and 1 SOL from `faucet.solana.com`. The USDC faucet gives 20 USDC once every two hours, so ask once.
7. The owner puts the payer wallet's custody ID (starts `cwlt_`) into `.env` as `SDP_WALLET_ID`.
8. `npm run setup -- check` should end with `Next: Ready`.
9. Run the desk with `npm run payouts`.

**Unknown:** whether the payee wallet needs its own SOL to send the probe back. If the return fails with a fee error, fund it with a little SOL from the same faucet.

**Kit limits:** 10 recipients and 100 test USDC per batch.

## Two-minute video

| Time         | Show                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 to 0:15 | Who it is for and the problem: a wrong address is a permanent loss, and today the check is a manual test payment and a "got it" in chat. |
| 0:15 to 0:35 | The desk: four payees by name, one unverified. A batch preview refuses the unverified payee and says why.                                |
| 0:35 to 1:05 | The payee page: set the address, the probe arrives, send it back, verified. Open both explorer links.                                    |
| 1:05 to 1:25 | The batch now pays all four. Open one payout in the explorer.                                                                            |
| 1:25 to 1:40 | Run the same batch again: nobody is paid twice. Show one failed test with its named reason.                                              |
| 1:40 to 2:00 | What was built today, what is mocked (the payee wallet is a sandbox wallet), the n8n run if built, and the first customer.               |

## README checklist

- Team name, track (Solana: Money That Moves), the problem, and what the product does in two sentences.
- A link to the video and one explorer link a judge can verify.
- Built today, reused (Alfrd Solana Kit, MIT, commit `3521e9d`), and mocked.
- One line per teammate.
- Shortest setup instructions, with placeholders for credentials.
- If Devin was used, say what for. If not, leave that section out.
