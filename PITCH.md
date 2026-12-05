# Locked positioning and scope

Locked at 12:48 on 5 December 2026. This supersedes the "What to claim" section of `HANDOFF.md` where they differ. The build is unchanged apart from the wording and one optional feature.

## One line

A buyer paying overseas suppliers in stablecoins, where a supplier's wallet must pass an automatic, two-way test payment (a Satoshi test) before any invoice is paid to it.

## Who it is for

- **Payer:** a business paying overseas suppliers in stablecoins.
- **Payee:** a supplier with a Solana wallet.

In the product and the video, say "buyer" and "supplier", not "payer" and "payee".

## The problem

A stablecoin payment cannot be recalled, and nothing checks a wallet address against the supplier it is meant for. A fake "we have changed our payment details" message is enough to redirect an invoice payment for good.

## The claim

The Satoshi test replaces the manual supplier-detail check: the call-back or bank confirmation letter a finance team uses before paying a new or changed supplier account. That check exists to stop invoice-redirection fraud, which is what this product stops.

Say first that the technique exists: exchanges use it for withdrawals, and compliance vendors sell it. What is different here is that it sits in front of ordinary supplier payouts, runs automatically in both directions, and is on by default.

## Do not claim

- That it replaces letters of credit or lines of credit. A letter of credit is a bank's promise that the seller gets paid, and a line of credit is borrowing. A Satoshi test guarantees no payment, no funds, and no delivery.
- "Nothing like this exists", "first", or "quantum-safe".

## Optional feature: proof of funds

Build this only after the core path (verify, then pay, with no double payment) has run on devnet.

- **What it does:** on the supplier's page, show whether the buyer's wallet holds enough test USDC to cover the supplier's pending payment, with the time it was checked.
- **Why:** it makes verification two-way. The buyer checks the supplier's wallet, and the supplier checks the buyer's funds.
- **How:** one call to `balance(client, wallet)` in `src/payments/wallets.ts`, compared with the pending amount in base units. Show "covers this payment: yes or no, as of HH:MM:SS", plus a devnet explorer link to the buyer's address so the supplier can check for themselves.
- **Label it honestly:** it is a balance at a moment in time, not a guarantee, because the buyer can still move the money. Put that sentence on the page.

## Roadmap line for the pitch

Locking funds and releasing them on delivery is the real analogue of a letter of credit. The kit has no escrow, so this is the next step after the hackathon, not part of today's build.

## Requirements found on a full read of the handbook

1. **Create the team in BuilderBase early.** Submit stays disabled until the team has three people and everyone is checked in to the event there.
2. **The README must state the expected token and amount** next to the explorer link or signature.
3. **Pace:** one input producing a usable output by 12:00, no new features after 14:00, record at 14:30, submit by 15:00.
4. **The product must show:** the recipient and amount before signing; separate states for waiting for approval, submitted, and confirmed; and a status check on the existing transaction before any retry is offered.
5. **The video must open a confirmed devnet transaction in an explorer,** be narrated by a teammate, and play without a login.
6. **Name the side challenge in BuilderBase.** For n8n, show a workflow execution and where a person steps in.
7. **Adapt the template's frontend** so it reads as this product, not the starter.

## Tokens

Test USDC is the payment. Test SOL only covers fees. Both are free devnet tokens.

## Questions for a Superteam mentor

- The Superteam listing names a three-minute pitch video. The handbook does not. Is it due by 15:00?
- Prizes are paid through Superteam Earn. Is a submission on the Earn listing also needed, or is BuilderBase enough?
- Does SDP itself check wallet ownership anywhere? If it does, drop that part of the claim.
