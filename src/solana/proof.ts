import { type Fetch } from '../payments/client.ts';
import { address } from '../payments/values.ts';
import { challengeMessage, verifySignedMessage } from './message.ts';
import { inspectReturn, type Rejection } from './transactions.ts';

export const TEST_AMOUNT = '0.01';

// Rechecks a supplier's wallet proof from the public chain alone: no SDP key, no server.
// Both legs must be finalised, signed by their sender, move exactly the test amount between
// the same two wallets, and the return must come after the test payment.
export async function checkProof(
  input: { probe: string; returned: string; buyer: string; supplier: string },
  fetcher: Fetch = fetch,
) {
  const buyer = address(input.buyer);
  const supplier = address(input.supplier);
  const [probe, back] = await Promise.all([
    inspectReturn(input.probe, { from: buyer, to: supplier, amount: TEST_AMOUNT }, fetcher),
    inspectReturn(input.returned, { from: supplier, to: buyer, amount: TEST_AMOUNT }, fetcher),
  ]);
  const problems: string[] = [];
  const leg = (name: string, r: typeof probe) => {
    if (r.status === 'not-finalized-or-unavailable')
      problems.push(`${name} is not finalised yet, or this RPC node does not have it.`);
    else
      for (const x of r.rejections as Rejection[])
        problems.push(`${name}: ${x.reason} (${x.code}).`);
  };
  leg('Test payment', probe);
  leg('Return', back);
  const sentAt = 'blockTime' in probe ? probe.blockTime : null;
  const returnedAt = 'blockTime' in back ? back.blockTime : null;
  if (sentAt !== null && returnedAt !== null && returnedAt < sentAt)
    problems.push('Return: it happened before the test payment, so it proves nothing (replayed).');
  if (problems.length === 0 && (sentAt === null || returnedAt === null))
    problems.push('The block times are unavailable, so the order cannot be checked.');
  return {
    pass: problems.length === 0,
    buyer,
    supplier,
    amount: TEST_AMOUNT,
    secondsBetween: sentAt !== null && returnedAt !== null ? returnedAt - sentAt : null,
    problems,
    explorers: { probe: probe.explorer, returned: back.explorer },
  };
}

// The fee-free variant: the test payment must have landed, and the supplier's key must have
// signed the challenge that names it. No second transaction exists to check.
export async function checkSignedProof(
  input: { probe: string; messageSignature: string; buyer: string; supplier: string },
  fetcher: Fetch = fetch,
) {
  const buyer = address(input.buyer);
  const supplier = address(input.supplier);
  const probe = await inspectReturn(
    input.probe,
    { from: buyer, to: supplier, amount: TEST_AMOUNT },
    fetcher,
  );
  const problems: string[] = [];
  if (probe.status === 'not-finalized-or-unavailable')
    problems.push('Test payment is not finalised yet, or this RPC node does not have it.');
  else
    for (const x of probe.rejections as Rejection[])
      problems.push(`Test payment: ${x.reason} (${x.code}).`);
  const message = challengeMessage({ wallet: supplier, buyer, probe: input.probe });
  let signed = false;
  try {
    signed = verifySignedMessage(supplier, message, input.messageSignature);
  } catch {
    signed = false;
  }
  if (!signed) problems.push("Signature: it is not the supplier key's signature of the challenge.");
  return {
    pass: problems.length === 0,
    buyer,
    supplier,
    amount: TEST_AMOUNT,
    message,
    problems,
    explorers: { probe: probe.explorer },
  };
}
