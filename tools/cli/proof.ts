import { checkProof, checkSignedProof } from '../../src/solana/proof.ts';
import { arg, commandLine, run } from './common.ts';

const USAGE =
  'Usage: proof TEST_SIGNATURE RETURN_SIGNATURE BUYER_ADDRESS SUPPLIER_ADDRESS\n' +
  '   or: proof --signed TEST_SIGNATURE MESSAGE_SIGNATURE BUYER_ADDRESS SUPPLIER_ADDRESS';
await run(async () => {
  const argv = process.argv.slice(2);
  const signed = argv.includes('--signed');
  const [probe, second, buyer, supplier] = commandLine(
    USAGE,
    4,
    argv.filter((a) => a !== '--signed'),
  ).args;
  const base = {
    probe: arg(probe, USAGE),
    buyer: arg(buyer, USAGE),
    supplier: arg(supplier, USAGE),
  };
  const head = [
    'Supplier wallet proof, read from public Solana devnet (test USDC)',
    `  Buyer:    ${base.buyer}`,
    `  Supplier: ${base.supplier}`,
    '',
  ];
  if (signed) {
    const r = await checkSignedProof({ ...base, messageSignature: arg(second, USAGE) });
    console.log(
      [
        ...head,
        ...(r.pass
          ? [
              `  PASS  Test payment: ${r.amount} USDC buyer -> supplier, signed by the buyer, finalised`,
              '  PASS  The supplier key signed the challenge naming that test payment:',
              `        "${r.message}"`,
              '',
              'PASS: the supplier wallet can receive USDC, and whoever holds its key signed for it.',
            ]
          : [...r.problems.map((p) => `  FAIL  ${p}`), '', 'FAIL: this is not a valid proof.']),
        '',
        `  ${r.explorers.probe}`,
      ].join('\n'),
    );
    if (!r.pass) process.exitCode = 1;
    return;
  }
  const r = await checkProof({ ...base, returned: arg(second, USAGE) });
  console.log(
    [
      ...head,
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
    ].join('\n'),
  );
  if (!r.pass) process.exitCode = 1;
});
