import '../app.js';
import '../motion.js';
import { Buffer } from 'buffer';
import type { TradeQuote } from './trade';

// Solana and Meteora SDK modules expect Buffer in browser globals.
(globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;

// Keep the product shell independent of SDK loading. The chain code is imported
// only after a deliberate devnet launch action and a deployed config is found.
type Fee = 2 | 3 | 4;
type ConfigFile = { network: 'devnet'; creatorFeeShare: 80; configs: Record<string, string>; legacyConfigs?: Record<string, string> };
const button = document.getElementById('deploy-button') as HTMLButtonElement;
const status = document.getElementById('deploy-status') as HTMLParagraphElement;
let configs: ConfigFile | null = null;
let marketPools: Array<{ mint: string; name: string; symbol: string; pool: string; creator: string; config: string; fee: Fee; creatorFeeShare: 30 | 80; progress: number; migrated: boolean }> = [];
let selectedPool: (typeof marketPools)[number] | null = null;
let acceptedQuote: TradeQuote | null = null;
let quoteRequest = 0;
type IndexedPool = { pool: string; mint: string; tradeCount: number; quoteVolumeLamports: string; complete: boolean; recentTrades: Array<{ signature: string; side: 'buy' | 'sell'; baseAmountRaw: string; quoteAmountLamports: string }> };
let indexedAt = '';
let indexedPools = new Map<string, IndexedPool>();
let marketFilter: 'all' | 'live' | 'graduated' = 'all';
const rpcUrl = import.meta.env.VITE_SOLANA_RPC_URL || (location.protocol === 'https:' ? `${location.origin}/api/rpc` : 'https://api.devnet.solana.com');
const tradePanel = document.getElementById('trade-panel') as HTMLFormElement;
const tradeStatus = document.getElementById('trade-status') as HTMLParagraphElement;
const quoteButton = document.getElementById('trade-quote-button') as HTMLButtonElement;
const tradeButton = document.getElementById('trade-submit-button') as HTMLButtonElement;

function clearTradeQuote() {
  quoteRequest++;
  acceptedQuote = null;
  tradeButton.disabled = true;
  (document.getElementById('trade-quote') as HTMLDivElement).hidden = true;
}

function formatRaw(raw: string, decimals: number) {
  const digits = raw.padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

function formatTradeAmount(raw: string, decimals: number) {
  const exact = formatRaw(raw, decimals);
  const value = Number(exact);
  if (!Number.isFinite(value)) return exact;
  return new Intl.NumberFormat('en-US', { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: value < 1 ? 6 : value < 1000 ? 4 : 2 }).format(value);
}

function renderHistory() {
  const status = document.getElementById('trade-history-status') as HTMLElement;
  const list = document.getElementById('trade-history-list') as HTMLDivElement;
  list.replaceChildren();
  const indexed = selectedPool && indexedPools.get(selectedPool.pool);
  const volume = document.getElementById('trade-stat-volume') as HTMLElement;
  const swaps = document.getElementById('trade-stat-swaps') as HTMLElement;
  if (!indexed || indexed.mint !== selectedPool?.mint) {
    status.textContent = 'Indexing pending'; volume.textContent = '—'; swaps.textContent = '—';
    list.textContent = 'Recent trades will appear when the devnet index updates.';
    return;
  }
  const time = new Date(indexedAt).toLocaleString();
  status.textContent = `${indexed.complete ? 'Updated' : 'Partial index · updated'} ${time}`;
  const exactVolume = formatRaw(indexed.quoteVolumeLamports, 9);
  volume.textContent = `${Number(exactVolume).toLocaleString('en-US', { maximumFractionDigits: 2 })} SOL`;
  volume.title = `${exactVolume} SOL`;
  swaps.textContent = String(indexed.tradeCount);
  for (const trade of indexed.recentTrades.slice(0, 5)) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(trade.signature)) continue;
    const link = document.createElement('a');
    link.href = `https://solscan.io/tx/${encodeURIComponent(trade.signature)}?cluster=devnet`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = `${trade.side === 'buy' ? 'Buy' : 'Sell'} · ${formatRaw(trade.baseAmountRaw, 6)} ${selectedPool?.symbol || 'tokens'} · ${formatRaw(trade.quoteAmountLamports, 9)} SOL`;
    link.setAttribute('aria-label', link.title);
    const side = document.createElement('span');
    side.className = `trade-side ${trade.side}`;
    side.textContent = trade.side === 'buy' ? 'Buy' : 'Sell';
    const amount = document.createElement('span');
    amount.textContent = `${formatTradeAmount(trade.baseAmountRaw, 6)} ${selectedPool?.symbol || 'tokens'}`;
    const sol = document.createElement('strong');
    sol.textContent = `${formatTradeAmount(trade.quoteAmountLamports, 9)} SOL ↗`;
    link.append(side, amount, sol);
    list.append(link);
  }
}

function selectPool(pool: (typeof marketPools)[number]) {
  selectedPool = pool;
  clearTradeQuote();
  tradePanel.hidden = false;
  (document.getElementById('trade-title') as HTMLElement).textContent = pool.name || `${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)}`;
  (document.getElementById('trade-avatar') as HTMLElement).textContent = (pool.symbol || pool.name || 'N').slice(0, 1).toUpperCase();
  (document.getElementById('trade-pool') as HTMLParagraphElement).textContent = `$${pool.symbol || 'TOKEN'} · ${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)} · ${pool.fee}% fixed fee`;
  (document.getElementById('trade-stage') as HTMLElement).textContent = pool.migrated ? 'Graduated' : 'On the curve';
  (document.getElementById('trade-stat-stage') as HTMLElement).textContent = pool.migrated ? 'Graduated' : `${Math.round(pool.progress * 100)}% to graduation`;
  (document.getElementById('proof-mint') as HTMLElement).textContent = pool.mint;
  (document.getElementById('proof-creator') as HTMLElement).textContent = pool.creator;
  (document.getElementById('proof-config') as HTMLElement).textContent = pool.config;
  (document.getElementById('proof-fee') as HTMLElement).textContent = `${pool.fee}% fixed · ${pool.creatorFeeShare}% creator / ${100 - pool.creatorFeeShare}% Noxmint of non-protocol fees`;
  (document.getElementById('proof-progress') as HTMLElement).textContent = pool.migrated ? 'Graduated to DAMM v2' : `${Math.round(pool.progress * 100)}% of 10 SOL graduation threshold`;
  (document.getElementById('trade-explorer') as HTMLAnchorElement).href = `https://solscan.io/token/${encodeURIComponent(pool.mint)}?cluster=devnet`;
  (document.getElementById('graduated-explorer') as HTMLAnchorElement).href = `https://solscan.io/token/${encodeURIComponent(pool.mint)}?cluster=devnet`;
  (document.getElementById('trade-graduated') as HTMLDivElement).hidden = !pool.migrated;
  (document.getElementById('trade-workflow') as HTMLDivElement).hidden = pool.migrated;
  quoteButton.disabled = pool.migrated;
  tradeStatus.textContent = pool.migrated ? 'Graduated to Meteora DAMM v2. Curve trading is closed; use the explorer to inspect the migrated pool.' : 'Trades are public on Solana devnet. Get a live quote before signing.';
  renderHistory();
  renderMarket();
  tradePanel.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
}

function renderMarket() {
  const market = document.getElementById('market-list') as HTMLDivElement;
  market.querySelectorAll('.market-row').forEach((row) => row.remove());
  const query = (document.getElementById('market-search') as HTMLInputElement).value.trim().toLowerCase();
  const order = (document.getElementById('market-sort') as HTMLSelectElement).value;
  (document.getElementById('market-sort') as HTMLSelectElement).hidden = marketPools.length < 2;
  const shown = marketPools.filter((pool) => (marketFilter === 'all' || (marketFilter === 'graduated' ? pool.migrated : !pool.migrated)) && [pool.name, pool.symbol, pool.mint, pool.pool].some((value) => value.toLowerCase().includes(query)));
  shown.sort((a, b) => order === 'graduation' ? b.progress - a.progress : a.mint.localeCompare(b.mint));
  if (selectedPool && !shown.some((pool) => pool.pool === selectedPool?.pool)) {
    selectedPool = null;
    tradePanel.hidden = true;
    clearTradeQuote();
  }
  const empty = document.getElementById('market-empty') as HTMLDivElement;
  empty.hidden = shown.length > 0;
  if (!shown.length && marketPools.length) {
    empty.querySelector('strong')!.textContent = query ? 'No matching launches' : marketFilter === 'live' ? 'No launches on the curve' : 'No graduated launches';
    empty.querySelector('p')!.textContent = query ? 'Try a token name, ticker, or mint address.' : 'Verified launches will appear here when they reach this stage.';
    empty.querySelector('a')!.hidden = true;
  }
  for (const pool of shown) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `market-row${selectedPool?.pool === pool.pool ? ' selected' : ''}`;
    row.setAttribute('aria-label', `${pool.migrated ? 'Inspect graduated' : 'Trade'} ${pool.name || pool.mint} on verified ${pool.fee}% devnet curve`);
    row.addEventListener('click', () => selectPool(pool));
    const avatar = document.createElement('span'); avatar.className = 'token-avatar'; avatar.textContent = (pool.symbol || pool.name || 'N').slice(0, 1).toUpperCase();
    const identity = document.createElement('span'); identity.className = 'market-identity';
    const name = document.createElement('strong'); name.textContent = pool.name || `${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)}`;
    const meta = document.createElement('small'); meta.textContent = `$${pool.symbol || 'TOKEN'} · ${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)}`;
    identity.append(name, meta);
    const fee = document.createElement('span'); fee.className = 'market-fee'; fee.textContent = `${pool.fee}% fixed fee`;
    const stage = document.createElement('span'); stage.className = `market-stage${pool.migrated ? ' graduated' : ''}`; stage.textContent = pool.migrated ? 'Graduated' : `${Math.round(pool.progress * 100)}% to graduation`;
    const action = document.createElement('span'); action.className = 'market-action'; action.textContent = pool.migrated ? 'Inspect ↗' : 'Trade ↗';
    row.append(avatar, identity, fee, stage, action);
    market.append(row);
  }
}

document.getElementById('market-search')?.addEventListener('input', renderMarket);
document.getElementById('market-sort')?.addEventListener('change', renderMarket);
document.querySelectorAll<HTMLButtonElement>('[data-market-filter]').forEach((filterButton) => filterButton.addEventListener('click', () => {
  marketFilter = filterButton.dataset.marketFilter as typeof marketFilter;
  document.querySelectorAll<HTMLButtonElement>('[data-market-filter]').forEach((item) => {
    const active = item === filterButton;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  });
  renderMarket();
}));
for (const id of ['trade-side', 'trade-amount', 'trade-slippage']) document.getElementById(id)?.addEventListener('input', clearTradeQuote);
tradePanel.addEventListener('submit', (event) => event.preventDefault());

quoteButton.addEventListener('click', async () => {
  if (!selectedPool || !configs || selectedPool.migrated) return;
  clearTradeQuote();
  const request = quoteRequest;
  quoteButton.disabled = true;
  tradeStatus.textContent = 'Reading the live pool and calculating a quote…';
  try {
    const { quoteDevnetTrade, formatTokenAmount } = await import('./trade');
    const side = (document.getElementById('trade-side') as HTMLSelectElement).value as 'buy' | 'sell';
    const amount = (document.getElementById('trade-amount') as HTMLInputElement).value.trim();
    const slippage = Number((document.getElementById('trade-slippage') as HTMLSelectElement).value);
    const configAddress = selectedPool.config;
    const quote = await quoteDevnetTrade(rpcUrl, selectedPool.pool, configAddress, selectedPool.fee, selectedPool.creatorFeeShare, side, amount, slippage);
    if (request !== quoteRequest || selectedPool.pool !== quote.pool) return;
    acceptedQuote = quote;
    const unit = side === 'buy' ? 'tokens' : 'SOL';
    const decimals = side === 'buy' ? 6 : 9;
    (document.getElementById('trade-output') as HTMLElement).textContent = `${formatTokenAmount(quote.expectedAmountOutRaw, decimals)} ${unit}`;
    (document.getElementById('trade-minimum') as HTMLElement).textContent = `${formatTokenAmount(quote.minimumAmountOutRaw, decimals)} ${unit}`;
    (document.getElementById('trade-quote') as HTMLDivElement).hidden = false;
    tradeButton.disabled = false;
    tradeStatus.textContent = 'Quote is valid for 30 seconds. Review the amount and minimum output before signing.';
  } catch (error) {
    tradeStatus.textContent = error instanceof Error ? error.message : 'Could not quote this trade.';
  } finally { quoteButton.disabled = false; }
});

tradeButton.addEventListener('click', async () => {
  const quote = acceptedQuote;
  if (!quote || selectedPool?.migrated) return;
  const browserWindow = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (browserWindow.phantom?.solana || browserWindow.solana) as { connect?: () => Promise<unknown>; signTransaction?: (tx: unknown) => Promise<unknown> } | undefined;
  if (!provider?.connect || !provider.signTransaction) { tradeStatus.textContent = 'A compatible Solana wallet extension is required to trade.'; return; }
  tradeButton.disabled = true;
  quoteButton.disabled = true;
  try {
    const { executeDevnetTrade } = await import('./trade');
    const wallet = await provider.connect() as { publicKey: import('@solana/web3.js').PublicKey };
    tradeStatus.textContent = 'Rechecking the quote. Your wallet will ask you to review the devnet swap.';
    const signedWallet = { publicKey: wallet.publicKey, signTransaction: provider.signTransaction.bind(provider) } as Parameters<typeof executeDevnetTrade>[0];
    const signature = await executeDevnetTrade(signedWallet, rpcUrl, quote);
    tradeStatus.textContent = `Swap confirmed on devnet. Transaction: ${signature}`;
    clearTradeQuote();
    if (configs) await loadMarket(configs);
  } catch (error) {
    clearTradeQuote();
    tradeStatus.textContent = error instanceof Error ? error.message : 'Devnet swap failed.';
  } finally { quoteButton.disabled = false; }
});

async function loadConfigs() {
  try {
    const response = await fetch('/devnet-configs.json', { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
    const data = await response.json() as ConfigFile;
    if (data.network !== 'devnet' || data.creatorFeeShare !== 80 || !['2', '3', '4'].every((fee) => typeof data.configs?.[fee] === 'string')) return;
    configs = data;
    button.disabled = false;
    status.textContent = 'Devnet configs are available. Review the launch draft, connect a wallet, and supply a metadata URL before creating a token.';
    await loadIndex();
    void loadMarket(data);
  } catch { /* The app remains a draft while configs are absent. */ }
}

async function loadMarket(data: ConfigFile) {
  const empty = document.getElementById('market-empty') as HTMLDivElement;
  const count = document.getElementById('launch-count') as HTMLSpanElement;
  try {
    const { listVerifiedPools } = await import('./chain');
    const pools = await listVerifiedPools(rpcUrl, data);
    marketPools = pools;
    if (selectedPool) {
      const refreshed = pools.find((pool) => pool.pool === selectedPool?.pool);
      if (!refreshed) { selectedPool = null; tradePanel.hidden = true; clearTradeQuote(); }
      else {
        selectedPool = refreshed;
        (document.getElementById('proof-progress') as HTMLElement).textContent = refreshed.migrated ? 'Graduated to DAMM v2' : `${Math.round(refreshed.progress * 100)}% of 10 SOL graduation threshold`;
        (document.getElementById('trade-stage') as HTMLElement).textContent = refreshed.migrated ? 'Graduated' : 'On the curve';
        (document.getElementById('trade-stat-stage') as HTMLElement).textContent = refreshed.migrated ? 'Graduated' : `${Math.round(refreshed.progress * 100)}% to graduation`;
        (document.getElementById('trade-graduated') as HTMLDivElement).hidden = !refreshed.migrated;
        (document.getElementById('trade-workflow') as HTMLDivElement).hidden = refreshed.migrated;
        quoteButton.disabled = refreshed.migrated;
        if (refreshed.migrated) { clearTradeQuote(); tradeStatus.textContent = 'Graduated to Meteora DAMM v2. Curve trading is closed.'; }
      }
    }
    count.textContent = `${pools.length} token${pools.length === 1 ? '' : 's'}`;
    (document.getElementById('market-source') as HTMLElement).textContent = 'Live devnet';
    renderMarket();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load devnet pools.';
    if (marketPools.length) {
      (document.getElementById('market-source') as HTMLElement).textContent = `Last indexed · live RPC unavailable`;
    } else {
      (document.getElementById('market-source') as HTMLElement).textContent = 'RPC unavailable';
      empty.querySelector('p')!.textContent = `Devnet market read failed: ${message}`;
    }
  }
}

async function loadIndex() {
  try {
    let response = await fetch('/api/index', { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) response = await fetch('/devnet-index.json', { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
    const snapshot = await response.json() as { network: string; indexedAt: string; market?: typeof marketPools; pools: IndexedPool[] };
    if (snapshot.network !== 'devnet' || !Array.isArray(snapshot.pools) || !Number.isFinite(Date.parse(snapshot.indexedAt))) return;
    indexedAt = snapshot.indexedAt;
    indexedPools = new Map(snapshot.pools.filter((item) => item.pool && item.mint && /^\d+$/.test(item.quoteVolumeLamports) && Array.isArray(item.recentTrades)).map((item) => [item.pool, item]));
    if (configs && Array.isArray(snapshot.market)) {
      const knownConfigs = new Map<string, { fee: number; share: number }>([...Object.entries(configs.configs).map(([fee, address]): [string, { fee: number; share: number }] => [address, { fee: Number(fee), share: 80 }]), ...Object.entries(configs.legacyConfigs || {}).map(([fee, address]): [string, { fee: number; share: number }] => [address, { fee: Number(fee), share: 30 }])]);
      marketPools = snapshot.market.filter((pool) => {
        const expected = knownConfigs.get(pool.config);
        return expected?.fee === pool.fee && expected.share === pool.creatorFeeShare && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool.mint) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool.pool) && typeof pool.migrated === 'boolean' && Number.isFinite(pool.progress);
      });
      (document.getElementById('launch-count') as HTMLElement).textContent = `${marketPools.length} token${marketPools.length === 1 ? '' : 's'}`;
      (document.getElementById('market-source') as HTMLElement).textContent = `Indexed ${new Date(snapshot.indexedAt).toLocaleString()}`;
      renderMarket();
    }
    if (selectedPool) renderHistory();
  } catch { /* An unavailable snapshot must not block the live chain market. */ }
}

async function readMetadata(url: string, name: string, symbol: string, description: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('Metadata URL must use HTTPS.');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Metadata URL returned ${response.status}.`);
  const metadata = await response.json() as Record<string, unknown>;
  if (metadata.name !== name || metadata.symbol !== symbol || metadata.description !== description) {
    throw new Error('Metadata name, ticker, or description does not match the launch form.');
  }
  if (typeof metadata.image !== 'string' || !metadata.image.startsWith('https://')) {
    throw new Error('Metadata must include a public HTTPS image URL.');
  }
}

async function hostMetadata(provider: { signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> }, wallet: { publicKey: { toString(): string } }, name: string, symbol: string, description: string) {
  if (!provider.signMessage) throw new Error('This wallet cannot sign the metadata hosting message. Use a wallet with signMessage or provide your own hosted metadata URL.');
  const file = (document.getElementById('token-image') as HTMLInputElement).files?.[0];
  if (!file || file.size > 2_000_000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG, or WebP token image under 2 MB.');
  const hash = async (value: ArrayBuffer | string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value))).map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const imageHash = await hash(await file.arrayBuffer());
  const website = (document.getElementById('token-website') as HTMLInputElement).value.trim();
  const twitter = (document.getElementById('token-x') as HTMLInputElement).value.trim();
  const details = { name, symbol, description, website, twitter, imageHash };
  const timestamp = Date.now();
  const message = `Noxmint devnet metadata\n${timestamp}\n${await hash(JSON.stringify(details))}`;
  const signed = await provider.signMessage(new TextEncoder().encode(message), 'utf8');
  const signature = signed instanceof Uint8Array ? signed : signed.signature;
  if (!(signature instanceof Uint8Array) || signature.length !== 64) throw new Error('Wallet returned an invalid message signature.');
  const form = new FormData();
  for (const [key, value] of Object.entries({ name, symbol, description, website, twitter, timestamp: String(timestamp), wallet: wallet.publicKey.toString(), signature: btoa(String.fromCharCode(...signature)) })) form.set(key, value);
  form.set('image', file);
  const response = await fetch('/api/metadata', { method: 'POST', body: form });
  const result = await response.json() as { uri?: string; error?: string };
  if (!response.ok || !result.uri) throw new Error(result.error || `Metadata hosting failed (${response.status}).`);
  (document.getElementById('metadata-uri') as HTMLInputElement).value = result.uri;
  return result.uri;
}

button.addEventListener('click', async () => {
  if (!configs) return;
  const name = (document.getElementById('token-name') as HTMLInputElement).value.trim();
  const symbol = (document.getElementById('token-symbol') as HTMLInputElement).value.trim().toUpperCase();
  const description = (document.getElementById('token-description') as HTMLTextAreaElement).value.trim();
  let metadataUri = (document.getElementById('metadata-uri') as HTMLInputElement).value.trim();
  const feeValue = Number((document.querySelector('input[name="fee"]:checked') as HTMLInputElement)?.value);
  if (!name || !/^[A-Z0-9]{1,10}$/.test(symbol) || !description || ![2, 3, 4].includes(feeValue)) {
    status.textContent = 'Complete the launch form with a valid name, ticker, description, and fee.';
    return;
  }
  const browserWindow = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (browserWindow.phantom?.solana || browserWindow.solana) as { publicKey?: unknown; connect?: () => Promise<unknown>; signTransaction?: (tx: unknown) => Promise<unknown>; signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> } | undefined;
  if (!provider?.connect || !provider.signTransaction) {
    status.textContent = 'A compatible Solana wallet extension is required to sign this devnet launch.';
    return;
  }
  button.disabled = true;
  try {
    const wallet = await provider.connect() as { publicKey: import('@solana/web3.js').PublicKey };
    if (!metadataUri) {
      status.textContent = 'Review the metadata hosting message in your wallet…';
      metadataUri = await hostMetadata(provider, wallet, name, symbol, description);
    }
    status.textContent = 'Checking the public metadata JSON…';
    await readMetadata(metadataUri, name, symbol, description);
    const fee = feeValue as Fee;
    const configAddress = configs.configs[String(fee)];
    status.textContent = 'Loading and verifying the on-chain config…';
    const { launchOnDevnet } = await import('./chain');
    const signedWallet = { publicKey: wallet.publicKey, signTransaction: provider.signTransaction.bind(provider) } as Parameters<typeof launchOnDevnet>[0];
    status.textContent = 'Preparing the transaction. Your wallet will ask you to review its signature.';
    const result = await launchOnDevnet(signedWallet, { name, symbol, metadataUri, fee, configAddress }, rpcUrl);
    status.textContent = `Token created and pool verified on devnet. Mint: ${result.mint}. Pool: ${result.pool}. Transaction: ${result.signature}.`;
    await loadMarket(configs);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Devnet launch failed.';
  } finally { button.disabled = false; }
});

document.getElementById('privacy-read-button')?.addEventListener('click', async () => {
  const button = document.getElementById('privacy-read-button') as HTMLButtonElement;
  const status = document.getElementById('privacy-status') as HTMLElement;
  const provider = ((window as Window & { solana?: unknown; phantom?: { solana?: unknown } }).phantom?.solana || (window as Window & { solana?: unknown }).solana) as { publicKey?: import('@solana/web3.js').PublicKey; connect?: () => Promise<{ publicKey: import('@solana/web3.js').PublicKey }>; signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> } | undefined;
  if (!provider?.connect || !provider.signMessage) { status.textContent = 'A wallet with message signing is required to read a private balance.'; return; }
  button.disabled = true;
  try {
    const connected = await provider.connect();
    status.textContent = 'Approve the viewing-key message in your wallet…';
    const { readPrivateBalance } = await import('./privacy');
    const result = await readPrivateBalance({ publicKey: connected.publicKey, signMessage: provider.signMessage.bind(provider) }, rpcUrl);
    (document.getElementById('private-balance') as HTMLElement).textContent = result.registered ? `${(Number(result.lamports) / 1e9).toLocaleString(undefined, { maximumFractionDigits: 9 })} SOL` : 'Not registered';
    status.textContent = result.registered ? 'Encrypted devnet balance decrypted in this browser. Refresh by signing again.' : 'This wallet has no Privacy Rings registration on devnet.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Private balance could not be read.';
  } finally { button.disabled = false; }
});

void loadConfigs();
