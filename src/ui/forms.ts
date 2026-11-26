import { tokenArt } from './kit';
import { IS_MAINNET } from '../network';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type Provider = { isPhantom?: boolean; connect: () => Promise<{ publicKey: { toString(): string } }>; on?: (event: string, cb: () => void) => void };

export let connectedWallet: string | null = null;

export function initLaunchForm() {
  const form = $<HTMLFormElement>('launch-form');
  const nameInput = $<HTMLInputElement>('token-name');
  const symbolInput = $<HTMLInputElement>('token-symbol');
  const descriptionInput = $<HTMLTextAreaElement>('token-description');
  const imageInput = $<HTMLInputElement>('token-image');
  const art = $('preview-art');
  const image = $<HTMLImageElement>('receipt-image');
  let imageUrl: string | null = null;
  let artKey = '';

  const fee = () => (document.querySelector('input[name="fee"]:checked') as HTMLInputElement | null)?.value || '3';
  function update() {
    const name = nameInput.value.trim();
    const symbol = symbolInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    $('receipt-name').textContent = name || 'Your token';
    $('receipt-symbol').textContent = `$${symbol || 'TICKER'}`;
    $('receipt-description').textContent = descriptionInput.value.trim() || 'Add a name and a description to see it take shape.';
    $('receipt-fee').textContent = `${fee()}% fee`;
    const key = `${name}|${symbol}` || 'noxmint';
    if (!imageUrl && key !== artKey) {
      artKey = key;
      art.querySelector('svg.art')?.remove();
      art.insertAdjacentHTML('afterbegin', tokenArt(key === '|' ? 'noxmint-preview' : key));
    }
  }
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  imageInput.addEventListener('change', () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    const file = imageInput.files?.[0];
    imageUrl = file ? URL.createObjectURL(file) : null;
    image.hidden = !imageUrl;
    if (imageUrl) {
      image.src = imageUrl;
      art.querySelector('svg.art')?.remove();
      const thumb = $('drop-thumb');
      thumb.replaceChildren();
      const small = document.createElement('img'); small.src = imageUrl; small.alt = ''; thumb.append(small);
    } else { artKey = ''; update(); }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const error = $('form-error');
    const fail = (message: string, input: HTMLElement) => { error.textContent = message; error.hidden = false; input.focus(); };
    const name = nameInput.value.trim();
    const symbol = symbolInput.value.trim().toUpperCase();
    if (!name || new TextEncoder().encode(name).length > 32) return fail('Give it a name of up to 32 bytes.', nameInput);
    if (!/^[A-Z0-9]{1,10}$/.test(symbol)) return fail('Use 1–10 letters or numbers for the ticker.', symbolInput);
    if (!descriptionInput.value.trim()) return fail('Add a short description.', descriptionInput);
    const file = imageInput.files?.[0];
    if (!$<HTMLInputElement>('metadata-uri').value.trim() && (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2_000_000)) return fail('Choose a PNG, JPEG or WebP picture under 2 MB.', imageInput);
    for (const id of ['token-website', 'token-x']) {
      const input = $<HTMLInputElement>(id);
      const value = input.value.trim();
      if (!value) continue;
      try { if (new URL(value).protocol !== 'https:') throw new Error(); } catch { return fail('Links need to start with https://.', input); }
    }
    error.hidden = true;
    symbolInput.value = symbol;
    update();
    $('receipt').classList.add('reviewed');
    $('receipt-footer').textContent = `Looks good. Open the wallet step to launch it${IS_MAINNET ? '' : ' on devnet'}.`;
    const step = $<HTMLDetailsElement>('launch-step');
    step.open = true;
    step.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  });
  update();
}

export function initWallet(rpcUrl: string) {
  const provider = () => {
    const w = window as Window & { solana?: Provider; phantom?: { solana?: Provider } };
    return w.solana?.isPhantom ? w.solana : w.phantom?.solana || w.solana;
  };
  async function refreshBalance() {
    if (!connectedWallet) return;
    try {
      const response = await fetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [connectedWallet, { commitment: 'confirmed' }] }) });
      if (!response.ok) throw new Error(`RPC returned ${response.status}`);
      const result = await response.json();
      if (result.error) throw new Error(result.error.message);
      $('wallet-balance').innerHTML = `${(result.result.value / 1e9).toLocaleString('en-US', { maximumFractionDigits: 4 })}<span class="unit">SOL</span>`;
      $('wallet-message').textContent = `Connected${IS_MAINNET ? '' : ' on devnet'}. Reading a balance never signs anything.`;
    } catch (error) {
      $('wallet-balance').textContent = 'Unavailable';
      $('wallet-message').textContent = `Balance could not be read: ${error instanceof Error ? error.message : 'network error'}`;
    }
  }
  async function connect() {
    const wallet = provider();
    if (!wallet?.connect) {
      $('wallet-message').textContent = `No Solana wallet found in this browser. Install Phantom or another wallet from its official site${IS_MAINNET ? '' : ', switch it to devnet'}, then come back.`;
      $('wallet-status').textContent = 'No wallet extension found';
      location.hash = '#/portfolio';
      return;
    }
    try {
      const response = await wallet.connect();
      connectedWallet = response.publicKey.toString();
      $('wallet-address').textContent = `${connectedWallet.slice(0, 6)}…${connectedWallet.slice(-6)}`;
      $('wallet-address').setAttribute('data-tip', connectedWallet);
      $('wallet-status').textContent = 'Connected';
      $('connect-button').textContent = `${connectedWallet.slice(0, 4)}…${connectedWallet.slice(-4)}`;
      $('wallet-connect-button').textContent = 'Refresh balance';
      window.dispatchEvent(new CustomEvent('noxmint:wallet', { detail: connectedWallet }));
      await refreshBalance();
    } catch (error) {
      $('wallet-message').textContent = error instanceof Error ? error.message : 'Connection was cancelled.';
    }
  }
  $('connect-button').addEventListener('click', () => (connectedWallet ? (location.hash = '#/portfolio') : connect()));
  $('wallet-connect-button').addEventListener('click', () => (connectedWallet ? refreshBalance() : connect()));
  provider()?.on?.('disconnect', () => {
    connectedWallet = null;
    $('wallet-status').textContent = 'Not connected';
    $('wallet-address').textContent = '—';
    $('wallet-balance').textContent = '—';
    $('connect-button').textContent = 'Connect wallet';
    $('wallet-connect-button').textContent = 'Connect wallet';
    $('wallet-message').textContent = 'Wallet disconnected.';
    window.dispatchEvent(new CustomEvent('noxmint:wallet', { detail: null }));
  });
}
