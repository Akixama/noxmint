const allowed = new Set(['getGenesisHash', 'getAccountInfo', 'getMultipleAccounts', 'getProgramAccounts', 'getBalance', 'getLatestBlockhash', 'getSlot', 'getSignatureStatuses', 'getTransaction', 'getSignaturesForAddress', 'getTokenAccountBalance', 'getTokenAccountsByOwner', 'getTokenLargestAccounts', 'simulateTransaction', 'sendTransaction', 'getFeeForMessage', 'getMinimumBalanceForRentExemption']);

/** Production runs mainnet (NOXMINT_NETWORK=mainnet); previews stay on devnet. */
const upstreamUrl = () => (process.env.NOXMINT_NETWORK === 'mainnet' ? process.env.HELIUS_MAINNET_RPC_URL : process.env.HELIUS_DEVNET_RPC_URL);

async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return Response.json({ error: 'POST required.' }, { status: 405 });
  const rpcUrl = upstreamUrl();
  if (!rpcUrl) return Response.json({ error: 'Solana RPC is not configured.' }, { status: 503 });
  if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return Response.json({ error: 'Origin not allowed.' }, { status: 403 });
  if (Number(request.headers.get('content-length') || 0) > 100_000) return Response.json({ error: 'Request too large.' }, { status: 413 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid JSON.' }, { status: 400 }); }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length < 1 || calls.length > 5 || calls.some((call) => !call || typeof call !== 'object' || !allowed.has((call as { method?: string }).method || ''))) return Response.json({ error: 'RPC method not allowed.' }, { status: 400 });
  try {
    const upstream = await fetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    return new Response(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ error: 'Devnet RPC unavailable.' }, { status: 502 }); }
}

export default { fetch: handler };
