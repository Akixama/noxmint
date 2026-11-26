// Forwards Privacy Rings indexer and prover calls to Helius's /v1/spr gateway on the site's network,
// so the API key stays on the server. Prover payloads are encrypted to the attested
// enclave by the SDK before they leave the browser; this proxy only passes bytes on.
const PATH = /^(?:[A-Za-z]{3,64}|attestation|prove\/[a-z0-9_]{1,64}(?:\/(?:status|indexed))?)$/;
const FORWARD_REQUEST = ['content-type', 'accept'];
const DROP_RESPONSE = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie']);

async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') return Response.json({ error: 'GET or POST required.' }, { status: 405 });
  const rpc = process.env.NOXMINT_NETWORK === 'mainnet' ? process.env.HELIUS_MAINNET_RPC_URL : process.env.HELIUS_DEVNET_RPC_URL;
  if (!rpc) return Response.json({ error: 'Privacy gateway is not configured.' }, { status: 503 });
  const url = new URL(request.url);
  if (request.headers.get('origin') && request.headers.get('origin') !== url.origin) return Response.json({ error: 'Origin not allowed.' }, { status: 403 });
  const path = (url.searchParams.get('path') || '').replace(/^\/+|\/+$/g, '');
  if (!PATH.test(path)) return Response.json({ error: 'Path not allowed.' }, { status: 400 });
  if (Number(request.headers.get('content-length') || 0) > 2_000_000) return Response.json({ error: 'Request too large.' }, { status: 413 });

  const upstream = new URL(rpc);
  upstream.pathname = `/v1/spr/${path}`;
  url.searchParams.forEach((value, key) => { if (key !== 'path' && key !== 'api-key') upstream.searchParams.set(key, value); });
  const headers = new Headers();
  FORWARD_REQUEST.forEach((name) => { const v = request.headers.get(name); if (v) headers.set(name, v); });
  // The SDK's enclave encryption headers (Spr-Tee, Spr-Tee-Enc, Spr-Tee-Ciphertext) and
  // delivery headers (X-Sync, X-Async) travel through untouched.
  request.headers.forEach((value, name) => {
    if (name.startsWith('spr-') || name === 'x-sync' || name === 'x-async' || name === 'retry-after') headers.set(name, value);
  });

  try {
    const response = await fetch(upstream, {
      method: request.method,
      headers,
      body: request.method === 'POST' ? await request.arrayBuffer() : undefined,
      signal: AbortSignal.timeout(110_000),
    });
    const out = new Headers({ 'Cache-Control': 'no-store' });
    response.headers.forEach((value, name) => { if (!DROP_RESPONSE.has(name)) out.set(name, value); });
    return new Response(response.body, { status: response.status, headers: out });
  } catch {
    return Response.json({ error: 'Privacy gateway unavailable.' }, { status: 502 });
  }
}

export default { fetch: handler };
