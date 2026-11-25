import { createHash, createPublicKey, verify } from 'node:crypto';
import { list, put } from '@vercel/blob';
import { PublicKey } from '@solana/web3.js';

const maxImageBytes = 2_000_000;
const allowedTypes = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
  if (!process.env.BLOB_READ_WRITE_TOKEN) return json({ error: 'Metadata hosting is not configured.' }, 503);
  const size = Number(request.headers.get('content-length') || 0);
  if (size > maxImageBytes + 20_000) return json({ error: 'Image exceeds 2 MB.' }, 413);
  if (!(request.headers.get('content-type') || '').includes('multipart/form-data')) return json({ error: 'Send the token as multipart form data.' }, 400);
  try {
    const form = await request.formData();
    const value = (key: string) => String(form.get(key) || '').trim();
    const name = value('name'), symbol = value('symbol').toUpperCase(), description = value('description');
    const website = value('website'), twitter = value('twitter'), telegram = value('telegram');
    const wallet = value('wallet'), timestamp = Number(value('timestamp'));
    const image = form.get('image');
    if (!(image instanceof File) || image.size < 1 || image.size > maxImageBytes || !allowedTypes.has(image.type)) return json({ error: 'Choose a PNG, JPEG, or WebP image under 2 MB.' }, 400);
    if (!name || Buffer.byteLength(name) > 32 || !/^[A-Z0-9]{1,10}$/.test(symbol) || !description || description.length > 500) return json({ error: 'Token details are invalid.' }, 400);
    if ([website, twitter, telegram].some((url) => url && (!url.startsWith('https://') || url.length > 200))) return json({ error: 'Links must be HTTPS.' }, 400);
    if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 5 * 60_000) return json({ error: 'Metadata signature expired. Sign again.' }, 400);
    const bytes = Buffer.from(await image.arrayBuffer());
    const magic = image.type === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) : image.type === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!magic) return json({ error: 'Image content does not match its format.' }, 400);
    const imageHash = digest(bytes);
    const details = { name, symbol, description, website, twitter, telegram, imageHash };
    const contentHash = digest(JSON.stringify(details));
    const message = `Noxmint devnet metadata\n${timestamp}\n${contentHash}`;
    const publicKey = new PublicKey(wallet);
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), publicKey.toBuffer()]);
    const signature = Buffer.from(value('signature'), 'base64');
    if (signature.length !== 64 || !verify(null, Buffer.from(message), createPublicKey({ key: der, format: 'der', type: 'spki' }), signature)) return json({ error: 'Wallet signature is invalid.' }, 401);
    const prefix = `metadata/${new Date(timestamp).toISOString().slice(0, 10)}/${wallet}/`;
    const existing = await list({ prefix, limit: 20 });
    const jsonPath = `${prefix}${contentHash}.json`;
    const imagePath = `${prefix}${contentHash}.${allowedTypes.get(image.type)}`;
    const prior = existing.blobs.find((blob) => blob.pathname === jsonPath);
    if (prior) return json({ uri: prior.url, image: existing.blobs.find((blob) => blob.pathname === imagePath)?.url });
    if (existing.blobs.filter((blob) => blob.pathname.endsWith('.json')).length >= 3) return json({ error: 'This wallet has reached its daily metadata limit.' }, 429);
    const hostedImage = await put(imagePath, bytes, { access: 'public', addRandomSuffix: false, allowOverwrite: false, contentType: image.type });
    const extensions = { ...(website ? { website } : {}), ...(twitter ? { twitter } : {}), ...(telegram ? { telegram } : {}) };
    const metadata = { name, symbol, description, image: hostedImage.url, ...(website ? { external_url: website } : {}), ...(Object.keys(extensions).length ? { extensions } : {}) };
    const hostedMetadata = await put(jsonPath, JSON.stringify(metadata), { access: 'public', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json' });
    return json({ uri: hostedMetadata.url, image: hostedImage.url });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Metadata upload failed.' }, 500);
  }
}

export default { fetch: handler };
