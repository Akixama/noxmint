import '../app.js';
import '../motion.js';
import { Buffer } from 'buffer';
import type { TradeQuote } from './trade';

// Solana and Meteora SDK modules expect Buffer in browser globals.
(globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;

// Keep the product shell independent of SDK loading. The chain code is imported
// only after a deliberate devnet launch action and a deployed config is found.
type Fee = 2 | 3 | 4;
type ConfigFile = { network: 'devnet'; configs: Record<string, string> };
const button = document.getElementById('deploy-button') as HTMLButtonElement;
const status = document.getElementById('deploy-status') as HTMLParagraphElement;
let configs: ConfigFile | null = null;
let marketPools: Array<{ mint: string; name: string; symbol: string; pool: string; creator: string; config: string; fee: Fee; progress: number }> = [];
let selectedPool: (typeof marketPools)[number] | null = null;
let acceptedQuote: TradeQuote | null = null;
let quoteRequest = 0;
const rpcUrl = import.meta.env.VITE_SOLANA_RPC_URL || 'https://api.devnet.solana.com';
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

function selectPool(pool: (typeof marketPools)[number]) {
  selectedPool = pool;
  clearTradeQuote();
  tradePanel.hidden = false;
  (document.getElementById('trade-title') as HTMLElement).textContent = pool.name || `${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)}`;
  (document.getElementById('trade-pool') as HTMLParagraphElement).textContent = `${pool.symbol ? `${pool.symbol} · ` : ''}${pool.fee}% fixed curve · ${pool.pool}`;
  (document.getElementById('proof-mint') as HTMLElement).textContent = pool.mint;
  (document.getElementById('proof-creator') as HTMLElement).textContent = pool.creator;
  (document.getElementById('proof-config') as HTMLElement).textContent = pool.config;
  (document.getElementById('proof-fee') as HTMLElement).textContent = `${pool.fee}% fixed · 30% creator / 70% platform`;
  (document.getElementById('proof-progress') as HTMLElement).textContent = `${Math.round(pool.progress * 100)}% of 10 SOL graduation threshold`;
  (document.getElementById('trade-explorer') as HTMLAnchorElement).href = `https://solscan.io/token/${encodeURIComponent(pool.mint)}?cluster=devnet`;
  tradeStatus.textContent = 'Trades are public on Solana devnet. Get a live quote before signing.';
  renderMarket();
  tradePanel.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
}

function renderMarket() {
  const market = document.querySelector('.market-window') as HTMLDivElement;
  market.querySelectorAll('.market-row').forEach((row) => row.remove());
  const query = (document.getElementById('market-search') as HTMLInputElement).value.trim().toLowerCase();
  const order = (document.getElementById('market-sort') as HTMLSelectElement).value;
  const shown = marketPools.filter((pool) => [pool.name, pool.symbol, pool.mint, pool.pool].some((value) => value.toLowerCase().includes(query)));
  shown.sort((a, b) => order === 'graduation' ? b.progress - a.progress : a.mint.localeCompare(b.mint));
  const empty = document.getElementById('market-empty') as HTMLDivElement;
  empty.hidden = shown.length > 0;
  if (!shown.length && marketPools.length) empty.querySelector('p')!.textContent = 'No verified devnet pools match that address.';
  for (const pool of shown) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `market-row${selectedPool?.pool === pool.pool ? ' selected' : ''}`;
    row.setAttribute('aria-label', `Trade ${pool.name || pool.mint} on verified ${pool.fee}% devnet curve`);
    row.addEventListener('click', () => selectPool(pool));
    const values = [
      `${pool.symbol ? `${pool.symbol} · ` : ''}${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)}`,
      `${pool.fee}% fixed`,
      `${pool.pool.slice(0, 7)}…${pool.pool.slice(-7)}`,
      `${Math.round(pool.progress * 100)}%`,
      'Config verified',
    ];
    for (const value of values) { const cell = document.createElement('span'); cell.textContent = value; row.append(cell); }
    market.append(row);
  }
}

document.getElementById('market-search')?.addEventListener('input', renderMarket);
document.getElementById('market-sort')?.addEventListener('change', renderMarket);
for (const id of ['trade-side', 'trade-amount', 'trade-slippage']) document.getElementById(id)?.addEventListener('input', clearTradeQuote);
tradePanel.addEventListener('submit', (event) => event.preventDefault());

quoteButton.addEventListener('click', async () => {
  if (!selectedPool || !configs) return;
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
    const quote = await quoteDevnetTrade(rpcUrl, selectedPool.pool, configAddress, selectedPool.fee, side, amount, slippage);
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
  if (!quote) return;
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
    if (data.network !== 'devnet' || !['2', '3', '4'].every((fee) => typeof data.configs?.[fee] === 'string')) return;
    configs = data;
    button.disabled = false;
    status.textContent = 'Devnet configs are available. Review the launch draft, connect a wallet, and supply a metadata URL before creating a token.';
    void loadMarket(data);
  } catch { /* The app remains a draft while configs are absent. */ }
}

async function loadMarket(data: ConfigFile) {
  const empty = document.getElementById('market-empty') as HTMLDivElement;
  const count = document.getElementById('launch-count') as HTMLSpanElement;
  try {
    const { listVerifiedPools } = await import('./chain');
    const pools = await listVerifiedPools(rpcUrl, data.configs);
    marketPools = pools;
    if (selectedPool) {
      const refreshed = pools.find((pool) => pool.pool === selectedPool?.pool);
      if (!refreshed) { selectedPool = null; tradePanel.hidden = true; clearTradeQuote(); }
      else {
        selectedPool = refreshed;
        (document.getElementById('proof-progress') as HTMLElement).textContent = `${Math.round(refreshed.progress * 100)}% of 10 SOL graduation threshold`;
      }
    }
    count.textContent = `${pools.length} token${pools.length === 1 ? '' : 's'}`;
    renderMarket();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load devnet pools.';
    empty.querySelector('p')!.textContent = `Devnet market read failed: ${message}`;
  }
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

button.addEventListener('click', async () => {
  if (!configs) return;
  const name = (document.getElementById('token-name') as HTMLInputElement).value.trim();
  const symbol = (document.getElementById('token-symbol') as HTMLInputElement).value.trim().toUpperCase();
  const description = (document.getElementById('token-description') as HTMLTextAreaElement).value.trim();
  const metadataUri = (document.getElementById('metadata-uri') as HTMLInputElement).value.trim();
  const feeValue = Number((document.querySelector('input[name="fee"]:checked') as HTMLInputElement)?.value);
  if (!name || !/^[A-Z0-9]{1,10}$/.test(symbol) || !description || ![2, 3, 4].includes(feeValue)) {
    status.textContent = 'Complete the launch form with a valid name, ticker, description, and fee.';
    return;
  }
  if (!metadataUri) { status.textContent = 'Add a public metadata JSON URL.'; return; }
  const browserWindow = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (browserWindow.phantom?.solana || browserWindow.solana) as { publicKey?: unknown; connect?: () => Promise<unknown>; signTransaction?: (tx: unknown) => Promise<unknown> } | undefined;
  if (!provider?.connect || !provider.signTransaction) {
    status.textContent = 'A compatible Solana wallet extension is required to sign this devnet launch.';
    return;
  }
  button.disabled = true;
  try {
    status.textContent = 'Checking the public metadata JSON…';
    await readMetadata(metadataUri, name, symbol, description);
    const fee = feeValue as Fee;
    const configAddress = configs.configs[String(fee)];
    status.textContent = 'Loading and verifying the on-chain config…';
    const { launchOnDevnet } = await import('./chain');
    const wallet = await provider.connect() as { publicKey: import('@solana/web3.js').PublicKey };
    const signedWallet = { publicKey: wallet.publicKey, signTransaction: provider.signTransaction.bind(provider) } as Parameters<typeof launchOnDevnet>[0];
    status.textContent = 'Preparing the transaction. Your wallet will ask you to review its signature.';
    const result = await launchOnDevnet(signedWallet, { name, symbol, metadataUri, fee, configAddress }, rpcUrl);
    status.textContent = `Token created and pool verified on devnet. Mint: ${result.mint}. Pool: ${result.pool}. Transaction: ${result.signature}.`;
    await loadMarket(configs);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Devnet launch failed.';
  } finally { button.disabled = false; }
});

void loadConfigs();
