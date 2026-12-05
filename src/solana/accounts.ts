import { readJson, type Fetch } from '../payments/client.ts';
import { address, list, record, USDC_MINT } from '../payments/values.ts';

const RPC = 'https://api.devnet.solana.com';
export type WalletRisk = { code: 'delegated' | 'frozen'; account: string; reason: string };

// Passing the wallet test proves control of the key, not that nobody else can move the
// funds. A token delegate (the approval a wallet drainer asks for) can sweep anything paid
// in, and a frozen account cannot receive at all. An RPC failure throws: unknown is not safe.
export async function walletRisks(owner: string, fetcher: Fetch = fetch): Promise<WalletRisk[]> {
  const response = await fetcher(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTokenAccountsByOwner',
      params: [
        address(owner),
        { mint: USDC_MINT },
        { encoding: 'jsonParsed', commitment: 'finalized' },
      ],
    }),
  });
  if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
  const data = record(await readJson(response));
  if (data.error !== undefined || data.id !== 1 || data.result === null)
    throw new Error('RPC could not list the wallet’s token accounts');
  return list(record(data.result).value).flatMap((entry): WalletRisk[] => {
    const e = record(entry);
    const account = address(e.pubkey);
    const info = record(record(record(record(e.account).data).parsed).info);
    if (info.owner !== owner || info.mint !== USDC_MINT)
      throw new Error('Unexpected token account in RPC answer');
    const risks: WalletRisk[] = [];
    if (typeof info.delegate === 'string')
      risks.push({
        code: 'delegated',
        account,
        reason: `Another address (${info.delegate}) is approved to move USDC out of this wallet. Revoke that approval, then set the address again.`,
      });
    if (info.state === 'frozen')
      risks.push({
        code: 'frozen',
        account,
        reason: 'This wallet’s USDC account is frozen, so it cannot receive payments.',
      });
    return risks;
  });
}
