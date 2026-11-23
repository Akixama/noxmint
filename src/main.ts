import '../app.js';
import '../motion.js';

// Keep the product shell independent of SDK loading. The chain code is imported
// only after a deliberate devnet launch action and a deployed config is found.
type Fee = 2 | 3 | 4;
type ConfigFile = { network: 'devnet'; configs: Record<string, string> };
const button = document.getElementById('deploy-button') as HTMLButtonElement;
const status = document.getElementById('deploy-status') as HTMLParagraphElement;
let configs: ConfigFile | null = null;
let marketPools: Array<{ mint: string; pool: string; fee: Fee; progress: number }> = [];

function renderMarket() {
  const market = document.querySelector('.market-window') as HTMLDivElement;
  market.querySelectorAll('.market-row').forEach((row) => row.remove());
  const query = (document.getElementById('market-search') as HTMLInputElement).value.trim().toLowerCase();
  const order = (document.getElementById('market-sort') as HTMLSelectElement).value;
  const shown = marketPools.filter((pool) => pool.mint.toLowerCase().includes(query) || pool.pool.toLowerCase().includes(query));
  shown.sort((a, b) => order === 'graduation' ? b.progress - a.progress : a.mint.localeCompare(b.mint));
  const empty = document.getElementById('market-empty') as HTMLDivElement;
  empty.hidden = shown.length > 0;
  if (!shown.length && marketPools.length) empty.querySelector('p')!.textContent = 'No verified devnet pools match that address.';
  for (const pool of shown) {
    const row = document.createElement('a');
    row.className = 'market-row';
    row.href = `https://solscan.io/token/${encodeURIComponent(pool.mint)}?cluster=devnet`;
    row.target = '_blank';
    row.rel = 'noopener noreferrer';
    const values = [
      `${pool.mint.slice(0, 7)}…${pool.mint.slice(-7)}`,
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
    const pools = await listVerifiedPools(import.meta.env.VITE_SOLANA_RPC_URL || 'https://api.devnet.solana.com', data.configs);
    marketPools = pools;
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
    const result = await launchOnDevnet(signedWallet, { name, symbol, metadataUri, fee, configAddress }, import.meta.env.VITE_SOLANA_RPC_URL || 'https://api.devnet.solana.com');
    status.textContent = `Token created and pool verified on devnet. Mint: ${result.mint}. Pool: ${result.pool}. Transaction: ${result.signature}.`;
    await loadMarket(configs);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Devnet launch failed.';
  } finally { button.disabled = false; }
});

void loadConfigs();
