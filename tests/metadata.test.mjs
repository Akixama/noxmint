import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import metadata from '../api/metadata.ts';

test('metadata upload requires a signed, valid image request', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = 'test-only-token';
  const form = new FormData();
  Object.entries({ name: 'Night Signal', symbol: 'SIGNAL', description: 'Devnet test', website: '', twitter: '', telegram: '', wallet: Keypair.generate().publicKey.toBase58(), timestamp: String(Date.now()), signature: Buffer.alloc(64).toString('base64') }).forEach(([key, value]) => form.set(key, value));
  form.set('image', new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'test.png', { type: 'image/png' }));
  const response = await metadata.fetch(new Request('https://noxmint.test/api/metadata', { method: 'POST', body: form }));
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /signature/i);
});
