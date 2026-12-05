# Two-minute video: script and shot list

Narrate it yourselves; AI narration is not allowed. Read the lines as a guide, not word for word. Delete this file before submitting, or keep it if the team wants it in the repo.

## Before you press record

1. Start the desk: `WEB_PORT=8790 npm run desk`, or `npm run desk` if port 8787 is free. Open `/template/desk/`.
2. Check the desk shows: Porto Textiles, Lagos Leatherworks and Hai Phong Ceramics as **Verified**; Monterrey Fittings as **Waiting for address**; Izmir Cotton Mills as **Failed wallet test**.
3. Copy Monterrey's supplier wallet address: `7DJsuj61nds9KcZ2ojGtktD5hd7C7AKKAom92L1Nep5c`.
4. Open a terminal in the repo with this command typed but not run:
   `npm run proof -- YP16r2PCHN92zb7wk4YsEEGayfEbgLC6vgV7cUKqYQJNexjf2asCHJ7izqXoYTbXiHz4tFLmvJJRYgKBu4SLZAQ 8XSDaSBMCaywp2P8x1E7hQpBPTBJ7mEKywtD642BvF5vVTpnMbB7J28eo4XkTs8wJdgVxwjTigVAWJ9WhaMS2CX D9Mqw7a28CBP9bfNVDGSHcZJdoK1BjBEoghGPAc6yoHP DBwH56drgaQvStHfkzBM9PGJivgvdJSND1kc2GkEreSK`
5. Use run reference `run-001`. `trial-001` and `rehearsal-001` are already used.
6. Do one silent run-through first. A test payment and its return take about 10 to 30 seconds to finalise, so you may want to cut the wait.

## Script

| Time      | On screen                                                                                                                                                               | Say                                                                                                                                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:15 | The desk headline.                                                                                                                                                      | "A business paying overseas suppliers in USDC has one irreversible risk: a fake 'we've changed our payment details' email. Finance teams stop that today with a phone call-back. This replaces the call-back with a test payment." |
| 0:15–0:35 | Type `INV-1041` / 0.25 for Porto Textiles and `INV-1042` / 0.40 for Monterrey. Click **Review payout**.                                                                 | "We pay invoices, not addresses. I never type a wallet. Monterrey hasn't proved its wallet, so its invoice is blocked, and the desk says why."                                                                                     |
| 0:35–1:05 | Click **Open** on Monterrey. Paste the address and save. Back on the desk, **Send test payment**, then **Approve test payment**. On Monterrey's page, **Send it back**. | "The supplier sets its own wallet. We send one cent, they send it back. The server reads the return from the chain: signed by that wallet, exactly one cent, newer than our payment, and no drainer approval on the account."      |
| 1:05–1:15 | Monterrey shows **Verified**. Click **Test payment returned by you** to open the explorer.                                                                              | "That's a confirmed devnet transaction anyone can open."                                                                                                                                                                           |
| 1:15–1:25 | The terminal: run `npm run proof`.                                                                                                                                      | "And anyone can recheck a proof from the public chain, with no account and no server of ours."                                                                                                                                     |
| 1:25–1:40 | Run reference `run-001`. Review, **Approve batch**, then **Check status**. Click **Review payout** again.                                                               | "Now the invoices go through. Running the same batch again pays nobody twice; it points back to the original."                                                                                                                     |
| 1:40–1:50 | Point at Izmir Cotton Mills.                                                                                                                                            | "This supplier submitted someone else's return. It failed with wrong sender."                                                                                                                                                      |
| 1:50–2:00 | The README.                                                                                                                                                             | "Built today on the Alfrd Solana Kit. The supplier wallets are sandbox wallets, everything is devnet test USDC. Next: escrow released on delivery."                                                                                |

## If something goes wrong on camera

- **The return says "waiting":** that is finality, 15 to 30 seconds on devnet. Wait; the page checks by itself.
- **A batch says "blocked: could not be checked on-chain":** the public devnet RPC did not answer. Click **Review payout** again.
- **You need a fresh failed or unverified supplier:** add one with **Add a supplier**. Never reuse a run reference with different invoices.
