import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@solana/web3.js';
import handleMetadata from '../api/metadata.ts';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==', 'base64');
const details = { name: 'Noxmint Metadata Test', symbol: 'NMTTEST', description: 'Public devnet metadata hosting test.', website: '', twitter: '', imageHash: createHash('sha256').update(png).digest('hex') };
const operator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(join(root, '.local', 'devnet-operator.json'), 'utf8'))));
const timestamp = Date.now();
const contentHash = createHash('sha256').update(JSON.stringify(details)).digest('hex');
const message = `Noxmint devnet metadata\n${timestamp}\n${contentHash}`;
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), operator.secretKey.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
const signature = sign(null, Buffer.from(message), privateKey).toString('base64');
const form = new FormData();
for (const [key, value] of Object.entries({ ...details, wallet: operator.publicKey.toBase58(), timestamp: String(timestamp), signature })) if (key !== 'imageHash') form.set(key, value);
form.set('image', new File([png], 'test.png', { type: 'image/png' }));
if (!process.argv.includes('--execute')) { console.log('Metadata request signed locally. Add --execute to upload the public devnet test image and JSON.'); process.exit(0); }
const response = await handleMetadata(new Request('https://noxmint.vercel.app/api/metadata', { method: 'POST', body: form }));
const result = await response.json();
if (!response.ok || !result.uri) throw new Error(`Metadata upload failed (${response.status}): ${result.error || 'unknown error'}`);
const hosted = await fetch(result.uri).then((res) => res.json());
if (hosted.name !== details.name || hosted.symbol !== details.symbol || hosted.description !== details.description || hosted.image !== result.image) throw new Error('Hosted metadata does not match the signed request.');
console.log(`Hosted metadata verified: ${result.uri}`);
