import { get } from '@vercel/blob';

async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') return Response.json({ error: 'GET required.' }, { status: 405 });
  if (!process.env.BLOB_READ_WRITE_TOKEN) return Response.json({ error: 'Indexer unavailable.' }, { status: 503 });
  try {
    const stored = await get('index/devnet.json', { access: 'public', useCache: false });
    if (!stored || stored.statusCode !== 200) return Response.json({ error: 'Index has not run yet.' }, { status: 404 });
    return new Response(stored.stream, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60', 'ETag': stored.blob.etag } });
  } catch {
    return Response.json({ error: 'Index temporarily unavailable.' }, { status: 503 });
  }
}

export default { fetch: handler };
