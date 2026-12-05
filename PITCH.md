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

## B2B changes to make now, in order

The core path has run on devnet, so these are next. Stop adding features at 14:00. Run the three checks before each push.

1. **Wording on screen and in the README.** Say "buyer" for the paying side and "supplier" for the paid side in every visible label, message, and heading in `templates/desk/`, `templates/payee/`, and `README.md`. Leave code identifiers such as `payee` alone; renaming them is risk for no gain.
2. **Pay invoices, not people.** On the desk, each payout row gets an invoice number next to the supplier and the amount. Send it as that row's `reference` in `payoutPreview` in `examples/alfrd-kit/verify.ts` (it is `payee.id` today). It must stay unique per row and match the kit's reference pattern, so validate it and fall back to the supplier ID when it is blank. Show it in the preview and in the per-recipient status.
3. **Refusal message in B2B terms.** A refused row should read like "Invoice INV-1042 to Porto Textiles is blocked: the supplier's wallet has not passed the test."
4. **Demo data.** Use invented overseas company names as suppliers. Keep one supplier unverified and one failed, so the video can show a blocked invoice and a named failure.
5. **Proof of funds** (the feature below). Do this last.
6. **README claim.** Replace the claim with the wording in "The claim" above, and change "the platform this track runs on activates a recipient from a typed address" to "the starter kit for this track", unless a mentor confirms it for the platform.

## Feature: proof of funds

Build this only after steps 1 to 4 above.

**Simplest version to build:** a "check the buyer's funds" box on the supplier's page. The supplier types the amount they are owed and gets yes or no. Add `GET /api/payee/funds` taking the supplier's link token and an amount, returning `{ covers, asOf, buyer }`. Never return the exact balance.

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
