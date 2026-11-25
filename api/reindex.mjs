import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runIndex } from '../scripts/index-devnet.mjs';

export const maxDuration = 300;

async function handler(request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const directory = await mkdtemp(join(tmpdir(), 'noxmint-index-'));
  try {
    const snapshot = await runIndex({ stateDir: directory, publishBlob: true });
    return Response.json({ indexedAt: snapshot.indexedAt, pools: snapshot.pools.length, market: snapshot.market.length });
  } catch (error) {
    console.error('Devnet index refresh failed:', error);
    return Response.json({ error: error instanceof Error ? error.message : 'Index failed.' }, { status: 500 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export default { fetch: handler };
