import { type Fetch } from '../payments/client.ts';

export const RPC = 'https://api.devnet.solana.com';

// The public devnet endpoint rate-limits. Reads are safe to repeat, so a 429 or 5xx is
// retried twice with a short pause; anything else is returned as it came.
export async function rpcPost(fetcher: Fetch, body: unknown, pauseMs = 500): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetcher(RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify(body),
    });
    if ((response.status !== 429 && response.status < 500) || attempt >= 2) return response;
    await new Promise((resolve) => setTimeout(resolve, pauseMs * (attempt + 1)));
  }
}
