# Verified payouts

**Alfrd Hackathon, Solana track (Money That Moves), 5 December 2026. Work in progress.**

A stablecoin payout desk on Solana devnet where nobody is paid until their wallet passes an automatic, two-way test payment (a Satoshi test).

## Status

- **Built today so far:** `examples/alfrd-kit/payees.ts` and `tests/web/payees.test.ts` (the payee store and its verification rules).
- **Reused:** this repository starts from the [Alfrd Solana Kit](https://github.com/trilltino/alfrd-solana-kit) (MIT, commit `3521e9d`). The kit's own guide and command reference is in [KIT.md](KIT.md).
- **Mocked:** nothing yet. No live devnet payment has been run for this project.

The plan, the remaining work, and the setup steps are in [HANDOFF.md](HANDOFF.md).

## Run the checks

```sh
npm ci
npm run format:check
npm run typecheck
npm test
```
