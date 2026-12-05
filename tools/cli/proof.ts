import { checkProof } from '../../src/solana/proof.ts';
import { arg, commandLine, run } from './common.ts';

const USAGE = 'Usage: proof TEST_SIGNATURE RETURN_SIGNATURE BUYER_ADDRESS SUPPLIER_ADDRESS';
await run(async () => {
  const [probe, returned, buyer, supplier] = commandLine(USAGE, 4).args;
  const r = await checkProof({
    probe: arg(probe, USAGE),
    returned: arg(returned, USAGE),
    buyer: arg(buyer, USAGE),
    supplier: arg(supplier, USAGE),
  });
  const lines = [
    'Supplier wallet proof, read from public Solana devnet (test USDC)',
    `  Buyer:    ${r.buyer}`,
    `  Supplier: ${r.supplier}`,
    '',
    ...(r.pass
      ? [
          `  PASS  Test payment: ${r.amount} USDC buyer -> supplier, signed by the buyer, finalised`,
          `  PASS  Return:       ${r.amount} USDC supplier -> buyer, signed by the supplier, finalised`,
          `  PASS  The return came ${r.secondsBetween} s after the test payment`,
          '',
          'PASS: the supplier wallet can receive USDC, and whoever holds its key sent it back.',
        ]
      : [...r.problems.map((p) => `  FAIL  ${p}`), '', 'FAIL: this is not a valid proof.']),
    '',
    `  ${r.explorers.probe}`,
    `  ${r.explorers.returned}`,
  ];
  console.log(lines.join('\n'));
  if (!r.pass) process.exitCode = 1;
});
