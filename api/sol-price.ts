// Mainnet SOL/USD spot, used only to show devnet amounts in familiar dollar terms.
const sources: Array<[string, (json: any) => number]> = [
  ['https://api.coinbase.com/v2/prices/SOL-USD/spot', (j) => Number(j?.data?.amount)],
  ['https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', (j) => Number(j?.solana?.usd)],
  ['https://api.kraken.com/0/public/Ticker?pair=SOLUSD', (j) => Number(Object.values<any>(j?.result || {})[0]?.c?.[0])],
];

async function handler(): Promise<Response> {
  for (const [url, read] of sources) {
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
      if (!response.ok) continue;
      const usd = read(await response.json());
      if (Number.isFinite(usd) && usd > 1 && usd < 100_000) {
        return Response.json({ usd, source: new URL(url).hostname, at: new Date().toISOString() }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600' } });
      }
    } catch { /* try the next source */ }
  }
  return Response.json({ error: 'SOL price unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}

export default { fetch: handler };
