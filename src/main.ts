import { Buffer } from 'buffer';
import type { TradeQuote } from './trade';
import { mountHero } from './ui/hero';
import { mountDiscoverScene, mountHowScene, mountLaunchScene, mountPortfolioScene } from './ui/scenes';
import { ago, amount, hashSeed, rng, artSquare, badge, compact, countUp, escapeHtml, fmt, miniCurve, moonPath, short, tiny, tokenHue, toast, usd } from './ui/kit';
import { SUPPLY, curveBuy, curveMcap, curveSell, fakeAddress, graduationSol, isNew, migrationTokens, tokensSold, raisedSol, sampleDataOn, sampleLaunches, type CurveId, type Launch, type Trade } from './ui/data';
import type { ChartMode, ChartStyle, PriceChart } from './ui/chart';
import { connectedWallet, initLaunchForm, initWallet } from './ui/forms';
import { enhanceSelect } from './ui/select';
import { bubbleSvg, clusterByFunder, type BubbleKind, type BubbleNode } from './ui/bubbles';
import { IS_MAINNET, NET, NET_LABEL, NETWORK, applyNetworkText, solscan, type Network } from './network';

// Solana and Meteora SDK modules expect Buffer in browser globals.
(globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;

type Fee = 2 | 3 | 4;
type ConfigFile = { network: Network; operator?: string; creatorFeeShare: 80; curve?: CurveId; configs: Record<string, string>; earlyConfigs?: Record<string, string>; legacyConfigs?: Record<string, string> };
type ChainPool = { mint: string; name: string; symbol: string; pool: string; creator: string; config: string; fee: Fee; creatorFeeShare: 30 | 80; curve?: CurveId; progress: number; migrated: boolean; uri?: string };
type IndexedPool = { pool: string; mint: string; tradeCount: number; quoteVolumeLamports: string; complete: boolean; recentTrades: Array<{ signature: string; side: 'buy' | 'sell'; baseAmountRaw: string; quoteAmountLamports: string; blockTime?: number }> };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const rpcUrl = import.meta.env.VITE_SOLANA_RPC_URL || (location.protocol === 'https:' ? `${location.origin}/api/rpc` : IS_MAINNET ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com');
const NOXTEST_MINT = 'CaaJd7pMLWFfE1QBYDcGaY5toKSVSE6M33XqaUEYedGW';

let configs: ConfigFile | null = null;
let chainPools: ChainPool[] = [];
let indexedAt = '';
let indexedPools = new Map<string, IndexedPool>();
/** On mainnet, two labelled demo launches keep the market from looking empty; they hide once 4 real launches exist. */
const MAINNET_DEMOS = ['MOTH', 'FERRY'];
const pickSamples = () => { const all = sampleLaunches(); return IS_MAINNET ? all.filter((l) => MAINNET_DEMOS.includes(l.symbol)) : all; };
let samples = pickSamples();
const visibleSamples = () => (IS_MAINNET && chainPools.length >= 4 ? [] : samples);
let marketState: 'loading' | 'ready' | 'error' = 'loading';
let marketFilter: 'all' | 'new' | 'live' | 'soon' | 'graduated' | 'watch' = 'all';
/** Watchlist is a per-browser convenience, so it lives in localStorage. */
const watchlist = new Set<string>((() => { try { return JSON.parse(localStorage.getItem('noxmint:watch') || '[]') as string[]; } catch { return []; } })());
function toggleWatch(mint: string) {
  if (watchlist.has(mint)) watchlist.delete(mint); else watchlist.add(mint);
  try { localStorage.setItem('noxmint:watch', JSON.stringify([...watchlist])); } catch { /* storage unavailable */ }
}
const aboutToGraduate = (l: Launch) => !l.migrated && l.progress >= 0.7;
let selected: Launch | null = null;
let acceptedQuote: TradeQuote | null = null;
let quoteRequest = 0;
const seenSignatures = new Set<string>();
let currentPage = '';
let chartMode: ChartMode = 'mcap';
let chartStyle: ChartStyle = 'candles';
let chartCur: 'usd' | 'sol' = 'usd';
let solUsd: number | null = null;
let chartTf = 0; // 0 picks a timeframe that fits the token's history
let priceChart: PriceChart | null = null;
let chartModule: Promise<typeof import('./ui/chart')> | null = null;
type LiveModule = typeof import('./live');
type Holders = Awaited<ReturnType<LiveModule['loadHolders']>>;
/** Live devnet reads for real launches, keyed by mint: pool state, latest swaps and holders. */
const live = new Map<string, { pool?: import('./live').LivePool; trades: Trade[]; holders?: Holders; at: number }>();
let liveTimer = 0;
let liveMint = '';
let walletBalances: { mint: string; sol: number; tokens: number } | null = null;

// ---------- Data ----------

type TokenMeta = { image?: string; description?: string; website?: string; twitter?: string; telegram?: string };
const metaCache = new Map<string, TokenMeta | 'loading' | 'failed'>();
const https = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]{3,300}$/.test(v) ? v : undefined);
/** The token's own metadata JSON (image, description, links), fetched once per URI. */
function tokenMeta(uri?: string): TokenMeta | undefined {
  if (!https(uri)) return undefined;
  const hit = metaCache.get(uri!);
  if (hit === undefined) {
    metaCache.set(uri!, 'loading');
    fetch(uri!, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then((j: Record<string, unknown>) => {
      const ext = (j.extensions && typeof j.extensions === 'object' ? j.extensions : {}) as Record<string, unknown>;
      metaCache.set(uri!, {
        image: https(j.image),
        description: typeof j.description === 'string' ? j.description.slice(0, 500) : undefined,
        website: https(ext.website) || https(j.external_url) || https(j.website),
        twitter: https(ext.twitter) || https(j.twitter),
        telegram: https(ext.telegram) || https(j.telegram),
      });
      render();
    }).catch(() => metaCache.set(uri!, 'failed'));
    return undefined;
  }
  return typeof hit === 'object' ? hit : undefined;
}

function realLaunches(): Launch[] {
  return chainPools.map((pool) => {
    const indexed = indexedPools.get(pool.pool);
    const trades: Trade[] = indexed && indexed.mint === pool.mint
      ? indexed.recentTrades.map((t) => ({ side: t.side, tokens: Number(t.baseAmountRaw) / 1e6, sol: Number(t.quoteAmountLamports) / 1e9, time: t.blockTime ? t.blockTime * 1000 : undefined, signature: t.signature, sample: false }))
      : [];
    const fresh = live.get(pool.mint);
    const known = new Set(trades.map((t) => t.signature));
    const extra = (fresh?.trades || []).filter((t) => !known.has(t.signature));
    // A live copy of a swap carries the trader, so it replaces the index copy.
    const liveBySig = new Map((fresh?.trades || []).map((t) => [t.signature, t]));
    const merged = [...extra, ...trades.map((t) => liveBySig.get(t.signature) ?? t)].sort((a, b) => (b.time || 0) - (a.time || 0));
    const times = merged.map((t) => t.time).filter((t): t is number => !!t);
    const curve = curveFor(pool.config);
    const meta = tokenMeta(pool.uri);
    const progress = fresh?.pool && !fresh.pool.migrated ? Math.min(1, fresh.pool.quoteReserveSol / graduationSol(curve)) : pool.progress;
    return {
      ...pool,
      curve,
      progress,
      migrated: fresh?.pool ? fresh.pool.migrated || pool.migrated : pool.migrated,
      sample: false,
      indexed: !!indexed || !!fresh,
      trades: merged,
      createdAt: times.length ? Math.min(...times) : undefined,
      volumeSol: indexed || extra.length ? (indexed ? Number(indexed.quoteVolumeLamports) / 1e9 : 0) + extra.reduce((s, t) => s + t.sol, 0) : undefined,
      tradeCount: indexed || extra.length ? (indexed?.tradeCount ?? 0) + extra.length : undefined,
      image: pool.mint === NOXTEST_MINT ? '/devnet-test/mark.svg' : meta?.image,
      links: meta ? { website: meta.website, twitter: meta.twitter, telegram: meta.telegram } : undefined,
      description: meta?.description ? meta.description : pool.mint === NOXTEST_MINT
        ? "Noxmint's first devnet launch. It ran the whole path: launch, buys and sells, fee claims and graduation."
        : `Launched on Noxmint with a fixed ${pool.fee}% trading fee.`,
    };
  });
}

/** New launches use the pump-sized configs; the two earlier sets used the 10 SOL curve. */
function curveFor(config: string): CurveId {
  return configs && Object.values(configs.configs).includes(config) ? (configs.curve || 'small') : 'small';
}

function allLaunches() { return [...realLaunches(), ...visibleSamples()]; }
const findLaunch = (mint: string) => allLaunches().find((l) => l.mint === mint) || null;

// ---------- Rendering helpers ----------

function statusBadge(l: Launch) {
  if (l.migrated) return badge('graduated', 'Graduated');
  if (isNew(l)) return badge('new', 'New');
  return badge('curve', `${Math.round(l.progress * 100)}% to full`, l.progress);
}

function card(l: Launch, index: number) {
  const el = document.createElement('article');
  const hot = !l.migrated && l.progress >= 0.85;
  el.className = `lc${hot ? ' hot' : ''}${l.migrated ? ' done' : ''}${selected?.mint === l.mint ? ' selected' : ''}`;
  el.style.setProperty('--i', String(index));
  if (!l.image) el.style.setProperty('--hue', String(tokenHue(l.mint)));
  const pct = Math.round((l.migrated ? 1 : l.progress) * 100);
  const last = [...l.trades].filter((t) => t.time).sort((a, b) => b.time! - a.time!)[0];
  const avatar = l.image ? `<img src="${encodeURI(l.image)}" alt="" />` : artSquare(l.mint);
  const fresh = isNew(l) ? '<span class="lc-new"><span class="radar" aria-hidden="true"></span>New</span>' : '';
  const change = changePct(l);
  el.innerHTML = `
    <div class="lc-head">
      <div class="lc-avatar">${avatar}</div>
      <div class="lc-id">
        <strong>${escapeHtml(l.name)}</strong>
        <span><span class="mono">$${escapeHtml(l.symbol)}</span>${l.createdAt ? ` · ${ago(l.createdAt).replace(' ago', '')}` : ''}${fresh}</span>
      </div>
      ${l.sample ? '<span class="lc-sample">Sample</span>' : ''}
    </div>
    <div class="lc-raise">
      <div><span>${mcapLabel(l)}</span><strong>${money(spotMcap(l))}</strong></div>
      ${change === null ? '' : `<span class="lc-chg ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '+' : ''}${change.toFixed(0)}%</span>`}
    </div>
    <div class="lc-chart">${miniCurve(l.progress, l.migrated)}<span class="lc-stage">${l.migrated ? 'Graduated' : `${pct}% bonded`}</span></div>
    <dl class="lc-stats">
      <div><dt>Volume</dt><dd>${l.volumeSol !== undefined ? money(l.volumeSol) : '—'}</dd></div>
      <div><dt>Trades</dt><dd>${l.tradeCount ?? '—'}</dd></div>
      <div><dt>Fee</dt><dd>${l.fee}%</dd></div>
    </dl>
    <div class="lc-foot">
      ${last ? `<span class="lc-last"><i class="${last.side}"></i>${last.side === 'buy' ? 'Bought' : 'Sold'} ${money(last.sol)} · ${ago(last.time!)}</span>` : '<span class="lc-last faint">Waiting for the first trade</span>'}
    </div>
    <button type="button" class="star lc-star" data-watch="${l.mint}" aria-pressed="${watchlist.has(l.mint)}" aria-label="${watchlist.has(l.mint) ? 'Remove from' : 'Add to'} watchlist"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg></button>
    <a class="card-link" href="#/token/${encodeURIComponent(l.mint)}" aria-label="${escapeHtml(l.name)}${l.sample ? ' (sample)' : ''}"></a>`;
  return el;
}

function sortLaunches(list: Launch[], order: string) {
  const by = {
    newest: (a: Launch, b: Launch) => (b.createdAt || 0) - (a.createdAt || 0),
    raised: (a: Launch, b: Launch) => raisedSol(b) - raisedSol(a),
    mcap: (a: Launch, b: Launch) => spotMcap(b) - spotMcap(a),
    volume: (a: Launch, b: Launch) => (b.volumeSol || 0) - (a.volumeSol || 0),
    active: (a: Launch, b: Launch) => (b.trades[0]?.time || 0) - (a.trades[0]?.time || 0),
    progress: (a: Launch, b: Launch) => (b.migrated ? -1 : b.progress) - (a.migrated ? -1 : a.progress),
    trades: (a: Launch, b: Launch) => (b.tradeCount || 0) - (a.tradeCount || 0),
  }[order] || (() => 0);
  return [...list].sort((a, b) => (a.sample === b.sample ? by(a, b) : a.sample ? 1 : -1));
}

function renderSampleBanners() {
  const on = sampleDataOn && visibleSamples().length > 0;
  document.querySelectorAll<HTMLElement>('[data-sample-banner]').forEach((el) => {
    el.hidden = !on;
    el.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-dasharray="2 2"/></svg><span>' + (IS_MAINNET ? 'Two demo launches show how the market works. They are tagged Sample, made up and can\'t be traded, and they disappear once real launches arrive.' : 'Sample data is on. Launches tagged Sample are made up to show how the market looks. They can\'t be traded and never link to the chain.') + '</span>';
  });
}

function renderHome() {
  const real = realLaunches();
  const volume = real.reduce((sum, l) => sum + (l.volumeSol || 0), 0);
  countUp(document.querySelector('[data-count="launches"]')!, real.length, (n) => String(Math.round(n)));
  countUp(document.querySelector('[data-count="volume"]')!, volume, (n) => fmt(n, 2));
  countUp(document.querySelector('[data-count="graduated"]')!, real.filter((l) => l.migrated).length, (n) => String(Math.round(n)));
  $('hero-status').textContent = marketState === 'error' ? `${NET_LABEL} read unavailable` : marketState === 'loading' ? (IS_MAINNET ? 'Reading Solana' : 'Reading Solana devnet') : (IS_MAINNET ? 'Live on Solana' : 'Live on Solana devnet');
  const grid = $('home-grid');
  grid.replaceChildren(...sortLaunches(allLaunches(), 'newest').slice(0, 8).map(card));
  renderStrip();
}

function renderStrip() {
  const events = allLaunches().flatMap((l) => l.trades.filter((t) => t.time).map((t) => ({ l, t })))
    .sort((a, b) => b.t.time! - a.t.time!).slice(0, 16);
  const track = $('live-track');
  track.replaceChildren(...events.map(({ l, t }, i) => {
    const a = document.createElement('a');
    a.className = 'event';
    a.href = `#/token/${encodeURIComponent(l.mint)}`;
    a.style.animationDelay = `${i * 40}ms`;
    a.innerHTML = `<span style="width: 32px; height: 32px; border-radius: 999px; overflow: hidden; flex-shrink: 0">${artSquare(l.mint, l.image)}</span><b>${escapeHtml(l.symbol)}</b><span class="side-${t.side}">${t.side === 'buy' ? 'bought' : 'sold'}</span><span class="num">${fmt(t.sol)} SOL</span><span class="faint">${ago(t.time!)}</span>${t.sample ? '<span class="faint">· Sample</span>' : ''}`;
    return a;
  }));
  if (!events.length) track.innerHTML = '<span class="faint" style="font-size: 13px">No trades indexed yet</span>';
}

function renderDiscover() {
  const all = allLaunches();
  const now = Date.now();
  const counts = { all: all.length, new: all.filter((l) => isNew(l, now)).length, live: all.filter((l) => !l.migrated).length, soon: all.filter(aboutToGraduate).length, graduated: all.filter((l) => l.migrated).length, watch: all.filter((l) => watchlist.has(l.mint)).length };
  for (const [key, value] of Object.entries(counts)) document.querySelector(`[data-filter-count="${key}"]`)!.textContent = String(value);
  countUp($('disc-live'), counts.live, (n) => String(Math.round(n)));
  countUp($('disc-grad'), counts.graduated, (n) => String(Math.round(n)));
  countUp($('disc-new'), counts.new, (n) => String(Math.round(n)));
  const query = $<HTMLInputElement>('market-search').value.trim().toLowerCase();
  const shown = sortLaunches(all.filter((l) => {
    if (marketFilter === 'new' && !isNew(l, now)) return false;
    if (marketFilter === 'live' && l.migrated) return false;
    if (marketFilter === 'graduated' && !l.migrated) return false;
    if (marketFilter === 'soon' && !aboutToGraduate(l)) return false;
    if (marketFilter === 'watch' && !watchlist.has(l.mint)) return false;
    return !query || [l.name, l.symbol, l.mint].some((v) => v.toLowerCase().includes(query));
  }), $<HTMLSelectElement>('market-sort').value);
  $('market-grid').replaceChildren(...shown.map(card));
  $('market-empty').hidden = shown.length > 0;
  const real = all.filter((l) => !l.sample).length;
  const source = marketState === 'loading' ? `Reading ${NET}…` : marketState === 'error' && !real ? `${NET_LABEL} read unavailable` : indexedAt ? `Indexed ${ago(Date.parse(indexedAt))}` : (IS_MAINNET ? 'Live on Solana' : 'Live devnet');
  $('market-source').textContent = `${shown.length} launch${shown.length === 1 ? '' : 'es'} · ${real} on-chain · ${source}`;
}

function curveChart(l: Launch) {
  const W = 640, H = 260, L = 48, R = 24, T = 32, B = 36;
  const pw = W - L - R, ph = H - T - B;
  const Q = graduationSol(l.curve);
  const price = (sol: number) => curveMcap(sol, l.curve);
  const p0 = price(0), p10 = price(Q);
  const X = (sol: number) => L + (sol / Q) * pw;
  const Y = (sol: number) => T + (1 - (price(sol) - p0) / (p10 - p0)) * ph;
  const raised = raisedSol(l);
  const pts = (to: number) => Array.from({ length: 61 }, (_, i) => (i / 60) * to).map((s) => `${X(s).toFixed(1)},${Y(s).toFixed(1)}`).join(' ');
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => f * Q).map((s) => `<line x1="${X(s)}" y1="${T}" x2="${X(s)}" y2="${T + ph}" stroke="rgba(240,239,234,.06)"/><text x="${X(s)}" y="${H - 12}" text-anchor="middle">${fmt(s, 1)} SOL</text>`).join('');
  const mx = X(raised), my = Y(raised);
  return `
    <defs><linearGradient id="fillg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f2e9" stop-opacity=".22"/><stop offset="1" stop-color="#f4f2e9" stop-opacity="0"/></linearGradient></defs>
    ${grid}
    <line x1="${L}" y1="${T + ph}" x2="${L + pw}" y2="${T + ph}" stroke="rgba(240,239,234,.14)"/>
    <text x="${L - 8}" y="${T + 4}" text-anchor="end">price</text>
    <polyline points="${pts(Q)}" fill="none" stroke="rgba(240,239,234,.22)" stroke-dasharray="3 5"/>
    ${raised > 0 ? `<polygon points="${X(0)},${T + ph} ${pts(raised)} ${mx},${T + ph}" fill="url(#fillg)"/><polyline class="curve-lit" pathLength="1" points="${pts(raised)}" fill="none" stroke="#f4f2e9" stroke-width="2"/>` : ''}
    <line x1="${X(Q)}" y1="${T}" x2="${X(Q)}" y2="${T + ph}" stroke="rgba(240,239,234,.3)" stroke-dasharray="2 4"/>
    <text x="${X(Q) - 6}" y="${T + ph - 8}" text-anchor="end">graduation</text>
    <circle cx="${mx}" cy="${my}" r="16" fill="rgba(244,242,233,.08)"/>
    <circle cx="${mx}" cy="${my}" r="9" fill="#0b0b0d" stroke="rgba(244,242,233,.5)"/>
    <path d="${moonPath(mx, my, 8.5, l.migrated ? 1 : l.progress)}" fill="#f4f2e9"/>
    <text x="${mx > W - 140 ? mx - 18 : mx + 16}" y="${my + (my < T + 30 ? 26 : -14)}" text-anchor="${mx > W - 140 ? 'end' : 'start'}" style="fill: #f0efea">${fmt(raised, 2)} SOL${l.migrated ? ' · complete' : ''}</text>`;
}

/** Market cap from the live DAMM v2 price once graduated, otherwise from the curve. */
const spotMcap = (l: Launch) => { const amm = live.get(l.mint)?.pool?.amm; return amm ? amm.priceSol * SUPPLY : curveMcap(raisedSol(l), l.curve); };
const mcapLabel = (l: Launch) => (l.migrated && !live.get(l.mint)?.pool?.amm ? 'Market cap at graduation' : 'Market cap');
const showUsd = () => chartCur === 'usd' && solUsd !== null;
/** A SOL amount in the viewer's chosen currency. */
const money = (sol: number) => (showUsd() ? usd(sol * solUsd!) : `${fmt(sol, 2)} SOL`);
const moneyAlt = (sol: number) => (showUsd() ? `${fmt(sol, 2)} SOL` : solUsd ? usd(sol * solUsd) : '');
const changePct = (l: Launch) => {
  const first = firstPrice(l);
  return first ? (spotMcap(l) / SUPPLY / first - 1) * 100 : null;
};
const firstPrice = (l: Launch) => {
  const first = [...l.trades].filter((t) => t.time && t.tokens > 0).sort((a, b) => a.time! - b.time!)[0];
  return first ? first.sol / first.tokens : null;
};

function setSeg(id: string, attr: string, value: string) {
  document.querySelectorAll<HTMLButtonElement>(`#${id} [data-${attr}]`).forEach((b) => b.classList.toggle('active', b.dataset[attr] === value));
}

async function renderChart(l: Launch) {
  if (!priceChart) {
    $('chart-empty').hidden = false;
    $('chart-empty').innerHTML = '<span class="spin"></span><span>Loading chart</span>';
  }
  const chart = await (chartModule ??= import('./ui/chart'));
  if (selected?.mint !== l.mint) return;
  priceChart ??= chart.mountPriceChart($('price-chart'), $('chart-legend'));
  const tf = chartTf || chart.autoTimeframe(l.trades);
  $('chart-tf').replaceChildren(...chart.TIMEFRAMES.map((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.tf = String(t.sec); b.textContent = t.label;
    b.classList.toggle('active', t.sec === tf);
    return b;
  }));
  setSeg('chart-mode', 'mode', chartMode);
  setSeg('chart-style', 'style', chartStyle);
  setSeg('chart-cur', 'cur', showUsd() ? 'usd' : 'sol');
  $('chart-cur').hidden = solUsd === null;
  const candles = priceChart.set(l.trades, { tf, mode: chartMode, style: chartStyle, solUsd: showUsd() ? solUsd : null, migrated: l.migrated, curve: l.curve, key: l.mint });

  const empty = $('chart-empty');
  empty.hidden = candles.length > 0;
  empty.innerHTML = !l.sample && !l.indexed
    ? '<strong>Waiting for the index</strong><span>Candles appear once the first trades are read from the chain.</span>'
    : '<strong>No trades yet</strong><span>The chart starts with the first buy.</span>';
  const label = chart.TIMEFRAMES.find((t) => t.sec === tf)?.label || '';
  const bar = ({ '1s': '1 second', '1m': '1 minute', '5m': '5 minutes', '15m': '15 minutes', '1h': '1 hour', '4h': '4 hours' } as Record<string, string>)[label] || label;
  $('chart-caption').textContent = `Each bar is ${bar}${showUsd() ? (IS_MAINNET ? ` · USD at the current SOL price, ${solUsd!.toFixed(2)}` : ` · USD at the mainnet SOL price, ${solUsd!.toFixed(2)}. Devnet SOL has no value`) : ''}`;
}

function renderSwapEstimate() {
  const l = selected;
  if (!l) return;
  const side = tradeSide();
  const raw = $<HTMLInputElement>('trade-amount').value.trim();
  const value = Number(raw);
  const raised = raisedSol(l);
  const slip = Number($<HTMLSelectElement>('trade-slippage').value) / 10_000;
  $('trade-unit').textContent = side === 'buy' ? 'SOL' : l.symbol;
  $('trade-receive-unit').textContent = side === 'buy' ? l.symbol : 'SOL';
  $('trade-fee').textContent = `${l.fee}% · ${l.creatorFeeShare}% to creator`;
  const bal = walletBalances && walletBalances.mint === l.mint ? walletBalances : null;
  $('trade-balance').textContent = bal ? `Balance ${side === 'buy' ? `${fmt(bal.sol, 3)} SOL` : `${amount(bal.tokens)} ${l.symbol}`}` : '';
  const presets = side === 'buy' ? ['0.1', '0.5', '1', '5'] : bal && bal.tokens > 0 ? ['25%', '50%', '75%', '100%'] : ['100K', '1M', '10M'];
  $('trade-presets').innerHTML = presets.map((p) => `<button type="button" data-preset="${p}">${p}</button>`).join('');
  const priceSol = curveMcap(raised, l.curve) / SUPPLY;
  const ok = raw !== '' && Number.isFinite(value) && value > 0;
  const solIn = side === 'buy' ? value : value * priceSol;
  $('trade-pay-usd').textContent = ok && solUsd ? usd(solIn * solUsd) : solUsd ? '$0' : '';
  if (!ok || (l.migrated && !acceptedQuote)) {
    if (ok && l.migrated) { $('trade-estimate-tag').textContent = 'Live pool quote'; $('trade-impact').textContent = '—'; updateSwapButton(); return; }
    if (!acceptedQuote) { $('trade-output').textContent = '0'; $('trade-receive-usd').textContent = solUsd ? '$0' : ''; $('trade-minimum').textContent = '—'; $('trade-impact').textContent = '—'; }
    $('trade-estimate-tag').textContent = '';
    updateSwapButton();
    return;
  }
  if (!acceptedQuote) {
    const est = side === 'buy' ? curveBuy(value, raised, l.fee, l.curve) : curveSell(value, raised, l.fee, l.curve);
    const out = side === 'buy' ? (est as { tokens: number }).tokens : (est as { sol: number }).sol;
    $('trade-output').textContent = amount(out);
    $('trade-receive-usd').textContent = solUsd ? usd((side === 'buy' ? out * priceSol : out) * solUsd) : '';
    $('trade-minimum').textContent = `${amount(out * (1 - slip))} ${side === 'buy' ? l.symbol : 'SOL'}`;
    $('trade-impact').textContent = `${est.impact < 0.01 ? '<0.01' : est.impact.toFixed(2)}%`;
    $('trade-impact').classList.toggle('warn', est.impact > 5);
    $('trade-estimate-tag').textContent = l.sample ? 'Curve estimate' : 'Estimate';
  }
  updateSwapButton();
}

function updateSwapButton() {
  const l = selected;
  const raw = $<HTMLInputElement>('trade-amount').value.trim();
  const label = !l ? 'Loading' : l.sample ? "Sample launch · can't trade" : !configs ? `${NET_LABEL} unavailable`
    : !raw || !(Number(raw) > 0) ? 'Enter an amount' : !acceptedQuote ? 'Getting live quote…' : `${tradeSide() === 'buy' ? 'Buy' : 'Sell'} ${l.symbol}`;
  tradeButton.textContent = label;
  tradeButton.disabled = !acceptedQuote || !!l?.sample;
  quoteButton.hidden = !l || l.sample || !configs;
}

/** Price at a moment, from the last trade at or before it (or the first trade after launch). */
function statsFor(l: Launch) {
  const asc = [...l.trades].filter((t) => t.time && t.tokens > 0).sort((a, b) => a.time! - b.time!);
  const now = Date.now();
  const spot = spotMcap(l) / SUPPLY;
  const priceAt = (ts: number) => { let p: number | null = null; for (const t of asc) { if (t.time! > ts) break; p = t.sol / t.tokens; } return p ?? (asc[0] ? asc[0].sol / asc[0].tokens : null); };
  const windows = [['5m', 300_000], ['1h', 3_600_000], ['6h', 21_600_000], ['24h', 86_400_000]] as const;
  const changes = windows.map(([label, ms]) => { const base = priceAt(now - ms); return { label, pct: base ? (spot / base - 1) * 100 : null }; });
  const day = asc.filter((t) => t.time! >= now - 86_400_000);
  const buys = day.filter((t) => t.side === 'buy'), sells = day.filter((t) => t.side === 'sell');
  const sum = (list: Trade[]) => list.reduce((s, t) => s + t.sol, 0);
  const ath = Math.max(spot, ...asc.map((t) => t.sol / t.tokens)) * SUPPLY;
  return { changes, buys: buys.length, sells: sells.length, buyVol: sum(buys), sellVol: sum(sells), vol24: sum(day), ath };
}

/** Deterministic holders for sample launches, so the tab shows what a real one looks like. */
function sampleHolders(l: Launch): Holders {
  const random = rng(hashSeed(`holders-${l.mint}`));
  const sold = tokensSold(raisedSol(l), l.curve);
  const count = l.progress === 0 ? 1 : Math.round(12 + l.progress * 380 + random() * 60);
  const weights = Array.from({ length: Math.min(19, Math.max(0, count - 1)) }, (_, i) => Math.pow(0.78, i) * (0.6 + random() * 0.8));
  const total = weights.reduce((a, b) => a + b, 0) / 0.62 || 1;
  const owners = weights.map(() => fakeAddress(random));
  const holders: Holders['holders'] = l.migrated ? [] : [{ owner: 'curve', tokenAccount: 'curve', amount: SUPPLY - sold, pct: ((SUPPLY - sold) / SUPPLY) * 100, label: 'curve' }];
  weights.forEach((w, i) => { const amount = (sold * w) / total; holders.push({ owner: owners[i], tokenAccount: owners[i], amount, pct: (amount / SUPPLY) * 100, label: i === 2 ? 'private' : i === 4 ? 'creator' : undefined }); });
  holders.sort((a, b) => b.amount - a.amount);
  return { holders, count, privateAmount: holders.find((h) => h.label === 'private')?.amount ?? 0, ringsVault: '' };
}

// ---------- Bubble map ----------

/** First-funder reads per mint. They cost a few RPC calls per wallet, so they run once, when the tab opens. */
const funderCache = new Map<string, Map<string, string | null> | 'loading'>();

/** Sample maps: two seeded clusters so a demo launch shows what a bundled launch looks like. */
function sampleFunders(l: Launch, owners: string[]) {
  const random = rng(hashSeed(`funders-${l.mint}`));
  const map = new Map<string, string | null>();
  owners.forEach((o, i) => map.set(o, i % 7 === 1 || i % 7 === 4 ? 'fund-a' : i % 9 === 3 || i % 9 === 6 ? 'fund-b' : random() < 0.1 ? 'fund-c' : null));
  return map;
}

function renderBubbles(l: Launch) {
  const panel = document.querySelector<HTMLElement>('[data-tab-panel="bubbles"]');
  if (!panel || panel.hidden) return;
  const holders = l.sample ? sampleHolders(l) : live.get(l.mint)?.holders;
  if (!holders) { $('bm').innerHTML = ''; $('bm-sum').textContent = ''; $('bm-status').textContent = `Reading holders from ${NET}…`; return; }
  const list = holders.holders.slice(0, 20);
  const wallets = list.filter((h) => !h.label || h.label === 'creator' || h.label === 'you').map((h) => h.owner);
  let funders: Map<string, string | null>;
  if (l.sample) funders = sampleFunders(l, wallets);
  else {
    const cached = funderCache.get(l.mint);
    if (!cached) {
      funderCache.set(l.mint, 'loading');
      import('./live').then((m) => m.loadFunders(rpcUrl, wallets)).then((f) => { funderCache.set(l.mint, f); if (selected?.mint === l.mint) renderBubbles(l); }).catch(() => funderCache.delete(l.mint));
    }
    funders = cached instanceof Map ? cached : new Map();
  }
  const owners = list.map((h) => h.owner);
  const { cluster, links, clusters } = clusterByFunder(owners, funders);
  const names: Record<string, string> = { curve: 'Bonding curve', amm: 'Meteora pool', private: 'Privacy Rings', creator: 'Creator', you: 'You' };
  const nodes: BubbleNode[] = list.map((h, i) => ({
    id: h.owner, pct: h.pct, kind: (h.label || 'holder') as BubbleKind, cluster: cluster[i],
    href: l.sample || h.label === 'curve' || h.label === 'amm' || h.label === 'private' ? undefined : solscan('account', h.owner),
    title: `${h.label ? names[h.label] : short(h.owner)} · ${h.pct.toFixed(2)}% of supply${cluster[i] !== undefined ? ` · cluster ${cluster[i]! + 1}` : ''}${l.sample ? ' · sample' : ''}`,
  }));
  $('bm').innerHTML = bubbleSvg(nodes, links);
  const linkedPct = nodes.filter((n) => n.cluster !== undefined).reduce((s, n) => s + n.pct, 0);
  const privPct = (holders.privateAmount / SUPPLY) * 100;
  const tracing = !l.sample && funderCache.get(l.mint) === 'loading';
  $('bm-sum').innerHTML = tracing ? 'Tracing who funded each top holder…' : (clusters
    ? `<b>${clusters}</b> cluster${clusters === 1 ? '' : 's'} of linked wallets · together they hold <b>${linkedPct.toFixed(1)}%</b>`
    : 'No linked wallets among the top 20 holders.') + (privPct > 0 ? ` · <b>${privPct < 0.01 ? '<0.01' : privPct.toFixed(2)}%</b> is held privately in Privacy Rings and can't be mapped` : '');
  $('bm-status').textContent = l.sample ? 'Sample map. Linked wallets are made up to show what a bundled launch looks like.' : 'Wallets are linked when the same address first funded them with SOL, or one funded the other. Wallets with more than 4,000 transactions are not traced. Click a bubble to open it on Solscan.';
}

async function refreshLive(mint: string) {
  const l = findLaunch(mint);
  if (!l || l.sample) return;
  const mod: LiveModule = await import('./live');
  const entry = live.get(mint) || { trades: [], at: 0 };
  try {
    const { pool, trades } = await mod.loadLive(rpcUrl, l.pool, l.mint);
    entry.pool = pool;
    entry.trades = trades;
  } catch { /* keep the last good read */ }
  try { entry.holders = await mod.loadHolders(rpcUrl, l.mint, { baseVault: entry.pool?.baseVault, creator: l.creator, viewer: connectedWallet || undefined }); } catch { /* holders are optional */ }
  try { if (connectedWallet) walletBalances = { mint, ...(await mod.loadWalletBalances(rpcUrl, connectedWallet, mint)) }; } catch { /* balances are optional */ }
  entry.at = Date.now();
  live.set(mint, entry);
  if (selected?.mint === mint && currentPage.startsWith('token/')) renderToken(mint);
}

function watchLive(mint: string) {
  if (liveMint === mint) return;
  liveMint = mint;
  clearInterval(liveTimer);
  walletBalances = null;
  void refreshLive(mint);
  liveTimer = window.setInterval(() => {
    if (!currentPage.startsWith('token/') || selected?.mint !== mint || document.hidden) return;
    void refreshLive(mint);
  }, 20_000);
}

function renderToken(mint: string) {
  const l = findLaunch(mint);
  if (!l) {
    $('trade-title').textContent = marketState === 'loading' ? 'Loading…' : 'Launch not found';
    $('token-meta').replaceChildren();
    $('token-desc').textContent = marketState === 'loading' ? `Reading ${NET}.` : 'This mint is not a verified Noxmint launch.';
    return;
  }
  const tokenChanged = selected?.mint !== l.mint;
  if (tokenChanged) { clearTradeQuote(); $<HTMLInputElement>('trade-amount').value = ''; }
  selected = l;
  if (!l.sample) watchLive(l.mint);
  document.title = `${l.name} ($${l.symbol}) · Noxmint`;
  $('token-art').innerHTML = artSquare(l.mint, l.image);
  $('trade-title').textContent = l.name;
  $('tk-symbol').textContent = `${l.symbol}`;
  $('tk-star').setAttribute('aria-pressed', String(watchlist.has(l.mint)));
  $('tk-star').setAttribute('aria-label', watchlist.has(l.mint) ? 'Remove from watchlist' : 'Add to watchlist');
  const meta = $('token-meta');
  meta.replaceChildren(statusBadge(l));
  if (l.sample) meta.append(badge('sample', 'Sample'));
  else { const v = document.createElement('a'); v.className = 'tk-verified'; v.href = '#rules'; v.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 8.5 2.5 2.5L12 5.5"/></svg>Verified config'; v.addEventListener('click', (e) => { e.preventDefault(); document.querySelector<HTMLButtonElement>('[data-tab="rules"]')?.click(); document.querySelector('.term .tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); meta.append(v); }
  if (!l.sample) {
    const copy = document.createElement('button');
    copy.type = 'button'; copy.className = 'copy'; copy.setAttribute('aria-label', 'Copy mint address');
    copy.innerHTML = `${short(l.mint)} <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>`;
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(l.mint); copy.firstChild!.textContent = 'Copied '; setTimeout(() => (copy.firstChild!.textContent = `${short(l.mint)} `), 1400); } catch { /* clipboard unavailable */ } });
    meta.append(copy);
  }
  if (l.createdAt) { const age = document.createElement('span'); age.textContent = `launched ${ago(l.createdAt)}`; meta.append(age); }
  $('token-desc').textContent = l.description;
  const linkButtons = ([['Website', l.links?.website], ['X', l.links?.twitter], ['Telegram', l.links?.telegram]] as Array<[string, string | undefined]>).filter(([, u]) => u).map(([label, u]) => `<a class="button button-quiet button-small" href="${escapeHtml(u!)}" target="_blank" rel="noopener noreferrer nofollow">${label} <span class="arrow">↗</span></a>`).join('');
  $('token-links').innerHTML = l.sample ? '' : `${linkButtons}<a class="button button-quiet button-small" href="${solscan('token', l.mint)}" target="_blank" rel="noopener noreferrer">Solscan <span class="arrow">↗</span></a>`;
  const sampleNote = $('token-sample');
  sampleNote.hidden = !l.sample;
  sampleNote.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-dasharray="2 2"/></svg><span>This is a sample launch. Its numbers and trades are made up and it can\'t be traded.</span>';

  // Price headline
  const mcap = spotMcap(l);
  const priceSol = mcap / SUPPLY;
  $('tk-price').textContent = showUsd() ? usd(priceSol * solUsd!) : `${tiny(priceSol)} SOL`;
  $('tk-price-alt').textContent = showUsd() ? `${tiny(priceSol)} SOL` : solUsd ? usd(priceSol * solUsd) : '';
  const first = firstPrice(l);
  const change = $('tk-change');
  if (first) {
    const pct = (priceSol / first - 1) * 100;
    change.className = pct >= 0 ? 'up' : 'down';
    change.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% since launch`;
  } else { change.className = ''; change.textContent = 'no trades yet'; }
  $('tk-mcap-label').textContent = mcapLabel(l);
  $('tk-mcap').textContent = money(mcap);

  // Stat cards
  const raised = raisedSol(l);
  const Q = graduationSol(l.curve);
  const buys = l.trades.filter((t) => t.side === 'buy').length;
  const lastTrade = [...l.trades].filter((t) => t.time).sort((a, b) => b.time! - a.time!)[0];
  const st = statsFor(l);
  const fresh = live.get(l.mint);
  const holders = l.sample ? sampleHolders(l) : fresh?.holders;
  const Qg = graduationSol(l.curve);
  $('stat-last').textContent = lastTrade ? `${lastTrade.side === 'buy' ? 'Buy' : 'Sell'} ${money(lastTrade.sol)}` : '—';
  $('stat-last-sub').textContent = lastTrade ? ago(lastTrade.time!) : 'no trades yet';
  $('stat-vol24').textContent = money(st.vol24);
  $('stat-vol24-sub').textContent = `${st.buys} buys · ${st.sells} sells`;
  $('stat-holders').textContent = holders?.count != null ? holders.count.toLocaleString('en-US') : '—';
  const top10 = holders ? holders.holders.filter((h) => h.label !== 'curve' && h.label !== 'private' && h.label !== 'amm').slice(0, 10).reduce((s, h) => s + h.pct, 0) : null;
  $('stat-holders-sub').textContent = top10 !== null ? `top 10 hold ${top10.toFixed(1)}%` : l.sample ? '' : `reading ${NET}…`;
  $('stat-ath').textContent = money(st.ath);
  $('stat-raised').textContent = l.migrated ? 'Graduated' : `${Math.round(l.progress * 100)}%`;
  $('stat-bar').style.width = `${Math.round((l.migrated ? 1 : l.progress) * 100)}%`;
  $('stat-raised-sub').textContent = l.migrated ? 'on Meteora DAMM v2' : `${fmt(raisedSol(l), 1)} of ${Qg} SOL`;

  // Bonding curve tab
  $('curve-chart').innerHTML = curveChart(l);
  $('chart-note').textContent = l.migrated ? `${Q} SOL in → migrated to Meteora DAMM v2, liquidity locked` : `${fmt(raised, 2)} of ${Q} SOL raised · ${fmt(Q - raised, 2)} SOL to graduation`;
  void renderChart(l);

  // Trades
  $('tab-trades-count').textContent = String(l.tradeCount ?? l.trades.length);
  $('trade-history-list').replaceChildren(...l.trades.slice(0, 30).map((t) => {
    const tr = document.createElement('tr');
    const tx = t.signature && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(t.signature)
      ? `<a href="${solscan('tx', t.signature)}" target="_blank" rel="noopener noreferrer" class="mono">${short(t.signature)} ↗</a>`
      : '<span class="faint">Sample</span>';
    const p = t.tokens > 0 ? t.sol / t.tokens : 0;
    const buy = t.side === 'buy';
    tr.className = buy ? 'buy' : 'sell';
    const tag = t.trader && t.trader === l.creator ? ' <span class="who">dev</span>' : t.trader && t.trader === connectedWallet ? ' <span class="who">you</span>' : '';
    const trader = t.trader ? (t.sample ? `<span class="mono faint">${short(t.trader)}</span>` : `<a class="mono" href="${solscan('account', t.trader)}" target="_blank" rel="noopener noreferrer">${short(t.trader)}</a>${tag}`) : '<span class="faint">—</span>';
    const when = t.time ? ago(t.time).replace(' ago', '') : '—';
    tr.innerHTML = `<td><span class="side ${t.side}">${buy ? 'Buy' : 'Sell'}</span></td><td class="mono">${showUsd() ? usd(p * solUsd!) : tiny(p)}</td><td>${fmt(t.sol, 3)} <span class="faint">SOL</span></td><td class="${t.side}">${buy ? '+' : '−'}${amount(t.tokens)} <span class="faint">${escapeHtml(l.symbol)}</span></td><td>${solUsd ? usd(t.sol * solUsd) : '—'}</td><td>${trader}</td><td>${t.sample || !t.signature ? `<span class="faint">${when}</span>` : `<a class="faint" href="${solscan('tx', t.signature)}" target="_blank" rel="noopener noreferrer" title="View transaction">${when} ↗</a>`}</td>`;
    return tr;
  }));
  $('trade-history-status').textContent = l.sample ? '' : fresh?.at ? `Live from ${NET}, refreshed ${ago(fresh.at)}.${IS_MAINNET ? '' : ' Older trades come from the daily index.'}` : 'Reading the latest trades from devnet…';
  if (!l.trades.length && l.indexed) $('trade-history-status').textContent = 'No trades yet. Be the first.';

  // Rules
  $('proof-mint').textContent = l.sample ? 'Sample' : l.mint;
  $('proof-creator').textContent = l.sample ? 'Sample' : l.creator;
  $('proof-config').textContent = l.sample ? 'Sample' : l.config;
  $('proof-fee').textContent = `${l.fee}% fixed · ${l.creatorFeeShare}% creator / ${100 - l.creatorFeeShare}% Noxmint after Meteora's cut`;
  $('proof-progress').textContent = l.migrated ? 'Reached · migrated to DAMM v2' : `${Math.round(l.progress * 100)}% of the ${graduationSol(l.curve)} SOL threshold`;

  renderBubbles(l);

  // Holders
  $('tab-holders-count').textContent = holders?.count != null ? holders.count.toLocaleString('en-US') : '';
  const labels: Record<string, string> = { curve: 'Bonding curve', amm: 'Meteora DAMM v2 pool', private: 'Privacy Rings · encrypted holders', creator: 'Creator', you: 'You' };
  $('holders-list').innerHTML = holders ? holders.holders.map((h, i) => {
    const who = h.label === 'curve' || h.label === 'private' || h.label === 'amm' ? `<b>${labels[h.label]}</b>` : l.sample ? `<span class="mono">${short(h.owner)}</span>` : `<a class="mono" href="${solscan('account', h.owner)}" target="_blank" rel="noopener noreferrer">${short(h.owner)}</a>`;
    const chip = h.label === 'creator' || h.label === 'you' ? ` <span class="who">${labels[h.label]}</span>` : '';
    return `<tr class="${h.label || ''}"><td class="faint">${i + 1}</td><td>${who}${chip}</td><td><span class="share"><i style="width:${Math.min(100, h.pct)}%"></i></span>${h.pct.toFixed(2)}%</td><td>${amount(h.amount)}</td></tr>`;
  }).join('') : '';
  const privPct = holders ? (holders.privateAmount / SUPPLY) * 100 : 0;
  $('holders-sum').innerHTML = holders ? `${holders.count != null ? `<b>${holders.count.toLocaleString('en-US')}</b> holders · ` : ''}top 10 hold <b>${(top10 ?? 0).toFixed(1)}%</b>${privPct > 0 ? ` · <b>${privPct < 0.01 ? '<0.01' : privPct.toFixed(2)}%</b> held privately in Privacy Rings, where amounts and owners are encrypted` : ''}` : '';
  $('holders-status').textContent = l.sample ? 'Sample holders.' : holders ? `Top 20 token accounts on ${NET}${fresh?.at ? `, refreshed ${ago(fresh.at)}` : ''}.` : `Reading holders from ${NET}…`;

  // About rows
  $('proof-created').textContent = l.createdAt ? new Date(l.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  $('proof-links').innerHTML = l.sample ? 'Sample' : `<a href="${solscan('token', l.mint)}" target="_blank" rel="noopener noreferrer">Solscan ↗</a>`;

  // Side panels
  $('chg-grid').innerHTML = st.changes.map((c) => `<div><span>${c.label}</span><b class="${c.pct === null ? '' : c.pct >= 0 ? 'up' : 'down'}">${c.pct === null ? '—' : `${c.pct >= 0 ? '+' : ''}${c.pct.toFixed(1)}%`}</b></div>`).join('');
  const kv = (rows: Array<[string, string]>) => rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  $('side-flow').innerHTML = kv([['24h buys', `${st.buys} · ${money(st.buyVol)}`], ['24h sells', `${st.sells} · ${money(st.sellVol)}`], ['Net flow', money(st.buyVol - st.sellVol)]]);
  $('side-stats-note').textContent = 'price change';
  const creatorShare = holders?.holders.filter((h) => h.label === 'creator').reduce((s, h) => s + h.pct, 0) ?? null;
  const feesTotal = fresh?.pool ? fresh.pool.totalFeesSol : (l.volumeSol ?? 0) * (l.fee / 100);
  $('side-audit').innerHTML = kv([
    ['Top 10 holders', top10 !== null ? `${top10.toFixed(1)}%` : '—'],
    ['Creator holds', creatorShare !== null ? `${creatorShare.toFixed(2)}%` : '—'],
    ['Held privately', holders ? `${privPct > 0 && privPct < 0.01 ? '<0.01' : privPct.toFixed(2)}%` : '—'],
    ['Mint authority', 'Revoked'],
    ['Total fees', money(feesTotal)],
    ...(fresh?.pool ? [['Creator fees unclaimed', money(fresh.pool.creatorFeeSol)] as [string, string]] : []),
  ]);
  const inCurve = fresh?.pool && !fresh.pool.migrated ? fresh.pool.quoteReserveSol : raisedSol(l);
  const leftForSale = l.migrated ? 0 : Math.max(0, (fresh?.pool ? fresh.pool.baseReserveTokens : SUPPLY - tokensSold(raisedSol(l), l.curve)) - migrationTokens(l.curve));
  const amm = fresh?.pool?.amm;
  $('side-pool').innerHTML = amm ? kv([
    ['Liquidity', `${fmt(amm.liquiditySol, 2)} SOL + ${amount(amm.liquidityTokens)}`],
    ['Liquidity value', money(amm.liquiditySol * 2)],
    ['LP', '100% permanently locked'],
    ['Pool fee', `${l.fee}% · ${l.creatorFeeShare}% of LP fees to the creator`],
    ['Pool', `<a class="mono" href="${solscan('account', amm.pool)}" target="_blank" rel="noopener noreferrer">${short(amm.pool)} ↗</a>`],
  ]) : kv([
    ['SOL in curve', `${fmt(inCurve, 2)} SOL`],
    ['Tokens left for sale', l.migrated ? 'none' : amount(leftForSale)],
    ['Graduates at', `${Qg} SOL · ${money(curveMcap(Qg, l.curve))} cap`],
    ['Pool', l.sample ? 'Sample' : `<a class="mono" href="${solscan('account', l.pool)}" target="_blank" rel="noopener noreferrer">${short(l.pool)} ↗</a>`],
  ]);
  $('side-pool-note').textContent = l.migrated ? 'Meteora DAMM v2' : 'Meteora bonding curve';
  $('side-audit-note').textContent = l.sample ? 'Sample' : 'From on-chain balances';

  // Swap
  $('trade-graduated').hidden = !l.migrated || l.sample;
  $('trade-sample').hidden = !l.sample;
  $<HTMLAnchorElement>('graduated-explorer').href = fresh?.pool?.amm ? `${solscan('account', fresh.pool.amm.pool)}` : `${solscan('token', l.mint)}`;
  // Live refreshes re-render the page; keep any quote or trade message the user is reading.
  if (tokenChanged) $('trade-status').textContent = l.sample ? '' : l.migrated ? 'Graduated: quotes and swaps use the locked Meteora DAMM v2 pool. Trades are public onchain.' : 'Trades are public onchain. Check the minimum before you sign.';
  renderSwapEstimate();
}

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
let portfolio: { owner: string; tokens: Map<string, number>; fees: Record<string, { unclaimedSol: number; claimedSol: number }>; at: number } | null = null;
let portfolioLoading = '';

/** Public Noxmint token balances and creator fees for the connected wallet. */
async function loadPortfolio(owner: string) {
  if (portfolioLoading === owner) return;
  portfolioLoading = owner;
  try {
    const tokens = new Map<string, number>();
    type Parsed = { value: Array<{ account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } } } }> };
    const result = await rpc<Parsed>('getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    for (const { account } of result.value) {
      const { mint, tokenAmount } = account.data.parsed.info;
      tokens.set(mint, (tokens.get(mint) || 0) + Number(tokenAmount.amount) / 10 ** tokenAmount.decimals);
    }
    const mine = realLaunches().filter((l) => l.creator === owner).map((l) => l.pool);
    const { creatorFees } = await import('./chain');
    const fees = mine.length ? await creatorFees(rpcUrl, mine) : {};
    portfolio = { owner, tokens, fees, at: Date.now() };
  } catch { /* keep the last read */ }
  portfolioLoading = '';
  if (currentPage.startsWith('portfolio')) renderPortfolio();
}

function renderPortfolio() {
  const owner = connectedWallet;
  $('fees-link').hidden = !owner || !configs || owner !== (configs as ConfigFile & { operator?: string }).operator;
  const launches = realLaunches();
  const mine = owner ? launches.filter((l) => l.creator === owner) : [];
  $('my-grid').replaceChildren(...mine.map(card));
  $('my-empty').hidden = mine.length > 0;
  $('my-empty-text').textContent = owner ? 'This wallet hasn\'t launched a token on Noxmint yet.' : 'Connect a wallet to see the tokens you launched.';
  if (owner && (!portfolio || portfolio.owner !== owner || Date.now() - portfolio.at > 30_000)) void loadPortfolio(owner);
  const data = portfolio && portfolio.owner === owner ? portfolio : null;

  // Holdings
  const held = data ? launches.filter((l) => (data.tokens.get(l.mint) || 0) > 0) : [];
  $('port-holdings').innerHTML = held.map((l) => {
    const qty = data!.tokens.get(l.mint)!;
    const value = qty * (spotMcap(l) / SUPPLY);
    return `<tr><td><a href="#/token/${encodeURIComponent(l.mint)}"><b>${escapeHtml(l.symbol)}</b></a> <span class="faint">${escapeHtml(l.name)}</span></td><td>${amount(qty)}</td><td>${money(value)}</td><td>${money(spotMcap(l))}</td><td>${l.migrated ? 'Graduated' : `${Math.round(l.progress * 100)}%`}</td></tr>`;
  }).join('');
  $('port-holdings-status').textContent = !owner ? 'Connect a wallet to see the Noxmint tokens it holds.' : !data ? `Reading ${NET}…` : held.length ? 'Public balances. Move any of them into your private balance below the wallet cards.' : 'This wallet holds no Noxmint tokens publicly.';
  $('port-holdings-note').textContent = data ? `Updated ${ago(data.at)}` : '';

  // Creator fees
  $('port-fees').innerHTML = data ? mine.map((l) => {
    const f = data.fees[l.pool];
    return `<tr><td><a href="#/token/${encodeURIComponent(l.mint)}"><b>${escapeHtml(l.symbol)}</b></a></td><td>${f ? `${fmt(f.unclaimedSol, 4)} SOL` : '—'}</td><td class="faint">${f ? `${fmt(f.claimedSol, 4)} SOL` : '—'}</td><td style="text-align:right"><button type="button" class="button button-quiet button-small" data-claim="${l.pool}" ${!f || f.unclaimedSol <= 0 ? 'disabled' : ''}>Claim</button></td></tr>`;
  }).join('') : '';
  $('port-fees-status').textContent = !owner ? 'Connect the wallet you launched with.' : !data ? `Reading ${NET}…` : mine.length ? 'Claims are sent to the launching wallet as SOL.' : 'This wallet has not launched a token, so it has no creator fees.';
}

$('port-fees').addEventListener('click', async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-claim]');
  if (!button || !connectedWallet) return;
  const w = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (w.phantom?.solana || w.solana) as { connect?: () => Promise<{ publicKey: import('@solana/web3.js').PublicKey }>; signTransaction?: (tx: unknown) => Promise<unknown> } | undefined;
  const status = $('port-fees-status');
  if (!provider?.connect || !provider.signTransaction) { status.textContent = 'You need a Solana wallet extension to claim.'; return; }
  button.disabled = true;
  try {
    const wallet = await provider.connect();
    status.textContent = 'Approve the claim in your wallet…';
    const { claimCreatorFees } = await import('./chain');
    const result = await claimCreatorFees({ publicKey: wallet.publicKey, signTransaction: provider.signTransaction.bind(provider) } as Parameters<typeof claimCreatorFees>[0], rpcUrl, button.dataset.claim!);
    toast(`<span class="radar"></span><span>Claimed ${fmt(result.sol, 4)} SOL in creator fees</span>`);
    status.innerHTML = `Claimed. <a href="${solscan('tx', result.signature)}" target="_blank" rel="noopener noreferrer">View on Solscan ↗</a>`;
    portfolio = null;
    renderPortfolio();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Claim failed.';
    button.disabled = false;
  }
});

function renderRows() {
  const steps: Array<[string, string, HTMLElement]> = [
    ['Launch', 'Pick a name, a picture and a 2–4% fee. One billion tokens are minted and the mint authority is revoked.', badge('curve', 'New moon', 0.04)],
    ['Trade on the curve', 'Anyone can buy and sell from the first second. The price rises as SOL comes in, and every trade is public.', badge('curve', 'Waxing', 0.5)],
    ['Graduate', 'At 85 SOL the pool moves to Meteora DAMM v2 and its liquidity is locked for good. The creator keeps 80% of fees.', badge('graduated', 'Full moon')],
    ['Hold unseen', 'Move tokens into your Privacy Rings balance on the Portfolio page. What you hold and send privately is encrypted; only keys opened in your browser can read it.', badge('built', IS_MAINNET ? 'Beta' : 'Live on devnet')],
  ];
  const rows = (target: string, list: typeof steps) => $(target).replaceChildren(...list.map(([title, text, b], i) => {
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<span class="idx">0${i + 1}</span><h3>${title}</h3><p>${text}</p>`;
    row.append(b); return row;
  }));
  rows('home-rows', steps);
  rows('how-rows', steps.map(([t, x, b]) => [t, x, b.cloneNode(true) as HTMLElement]));
  rows('status-rows', [
    ['Product and market', 'Launch flow, market, token pages, graduated trading and fee claims are live.', badge('built', 'Built')],
    IS_MAINNET ? ['Meteora integration', 'Launch, trades, graduation and fee claims run on Meteora DBC and DAMM v2 on mainnet.', badge('built', 'Live')] : ['Meteora devnet integration', 'Launch, trades, fee claims and graduation verified on devnet. Browser-wallet tests remain.', badge('curve', 'Wallet tests left', 0.8)],
    ['Private holding', `Create a private balance, move SOL or launch tokens in, send privately and move out. ${IS_MAINNET ? 'Beta on mainnet' : 'Tested on devnet'}; browser wallets must sign Solana version 1 transactions.`, badge('built', IS_MAINNET ? 'Beta' : 'Live on devnet')],
    ['Mainnet', 'After end-to-end tests, dependency fixes and an independent security review.', badge('gated', 'Gated')],
  ]);
}

// ---------- Router ----------

const legacy: Record<string, string> = { '#home': '#/', '#discover': '#/discover', '#launch': '#/launch', '#wallet': '#/portfolio', '#protocol': '#/how', '#mechanism': '#/how', '#build-status': '#/how' };

function route() {
  if (legacy[location.hash]) { history.replaceState(null, '', legacy[location.hash]); }
  const [page = '', arg = ''] = location.hash.replace(/^#\/?/, '').split('/');
  const name = ['discover', 'token', 'launch', 'portfolio', 'how', 'fees'].includes(page) ? page : 'home';
  const key = `${name}/${arg}`;
  if (key !== currentPage) {
    document.querySelectorAll<HTMLElement>('[data-page]').forEach((el) => { el.hidden = el.dataset.page !== name; });
    document.querySelectorAll<HTMLAnchorElement>('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (name === 'token' ? 'discover' : name)));
    if (currentPage) window.scrollTo({ top: 0, behavior: 'auto' });
    const active = document.querySelector<HTMLElement>(`[data-page="${name}"]`);
    active?.classList.remove('page'); void active?.offsetWidth; active?.classList.add('page');
    currentPage = key;
    if (name !== 'token') document.title = 'Noxmint · Launch openly. Hold unseen.';
  }
  render();
}

function render() {
  const [page = '', arg = ''] = currentPage.split('/');
  renderSampleBanners();
  if (page === 'home') renderHome();
  if (page === 'discover') renderDiscover();
  if (page === 'token') renderToken(decodeURIComponent(arg));
  if (page === 'portfolio') renderPortfolio();
  if (page === 'fees') renderFees();
}

// ---------- Trading ----------

const tradeStatus = $('trade-status');
const quoteButton = $<HTMLButtonElement>('trade-quote-button');
const tradeButton = $<HTMLButtonElement>('trade-submit-button');
const tradeSide = () => ((document.querySelector('input[name="trade-side"]:checked') as HTMLInputElement | null)?.value || 'buy') as 'buy' | 'sell';

function updateUnit() { renderSwapEstimate(); }

let quoteTimer = 0;
/** Live quotes follow the amount, like a swap box. The curve estimate shows until one arrives. */
function scheduleQuote() {
  clearTimeout(quoteTimer);
  const l = selected;
  if (!l || l.sample || !configs || !(Number($<HTMLInputElement>('trade-amount').value) > 0)) return;
  quoteTimer = window.setTimeout(() => quoteButton.click(), 650);
}

function clearTradeQuote() {
  quoteRequest++;
  acceptedQuote = null;
  tradeButton.disabled = true;
  $('trade-quote').hidden = true;
  $('trade-panel').classList.remove('ready');
  if (selected) updateSwapButton();
}

function formatRaw(raw: string, decimals: number) {
  const digits = raw.padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

for (const el of document.querySelectorAll('input[name="trade-side"], #trade-amount, #trade-slippage')) el.addEventListener('input', (event) => {
  if ((event.target as HTMLElement).getAttribute('name') === 'trade-side') $<HTMLInputElement>('trade-amount').value = '';
  clearTradeQuote(); renderSwapEstimate(); scheduleQuote();
});
$('trade-presets').addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]');
  if (!b) return;
  const v = b.dataset.preset!;
  const held = walletBalances && walletBalances.mint === selected?.mint ? walletBalances.tokens : 0;
  $<HTMLInputElement>('trade-amount').value = v.endsWith('%') ? String(Math.floor(held * parseFloat(v) / 100 * 1e6) / 1e6) : String(v.endsWith('M') ? parseFloat(v) * 1e6 : v.endsWith('K') ? parseFloat(v) * 1e3 : v);
  clearTradeQuote(); renderSwapEstimate(); scheduleQuote();
});
$('trade-flip').addEventListener('click', () => {
  const next = document.querySelector<HTMLInputElement>(`input[name="trade-side"][value="${tradeSide() === 'buy' ? 'sell' : 'buy'}"]`)!;
  next.checked = true;
  next.dispatchEvent(new Event('input', { bubbles: true }));
});
$('trade-panel').addEventListener('submit', (event) => event.preventDefault());

quoteButton.addEventListener('click', async () => {
  const l = selected;
  if (!l || l.sample || !configs) return;
  clearTradeQuote();
  const request = quoteRequest;
  quoteButton.disabled = true;
  tradeStatus.textContent = 'Reading the live pool…';
  try {
    const { quoteDevnetTrade, quoteGraduatedTrade, formatTokenAmount } = await import('./trade');
    const side = tradeSide();
    const amountIn = $<HTMLInputElement>('trade-amount').value.trim();
    const slippage = Number($<HTMLSelectElement>('trade-slippage').value);
    const quote = await (l.migrated ? quoteGraduatedTrade : quoteDevnetTrade)(rpcUrl, l.pool, l.config, l.fee, l.creatorFeeShare, l.curve, side, amountIn, slippage);
    // A graduated quote names the DAMM v2 pool, so match on the token, not the curve pool.
    if (request !== quoteRequest || selected?.mint !== quote.mint) return;
    acceptedQuote = quote;
    const unit = side === 'buy' ? l.symbol : 'SOL';
    const decimals = side === 'buy' ? 6 : 9;
    const out = Number(formatTokenAmount(quote.expectedAmountOutRaw, decimals));
    $('trade-output').textContent = amount(out);
    if (solUsd) $('trade-receive-usd').textContent = usd((side === 'buy' ? out * (curveMcap(raisedSol(l), l.curve) / SUPPLY) : out) * solUsd);
    $('trade-estimate-tag').textContent = 'Live quote';
    $('trade-minimum').textContent = `${formatTokenAmount(quote.minimumAmountOutRaw, decimals)} ${unit}`;
    $('trade-quote').hidden = false;
    $('trade-panel').classList.add('ready');
    updateSwapButton();
    tradeStatus.textContent = 'Quote holds for 30 seconds. Check the minimum before you sign.';
  } catch (error) {
    tradeStatus.textContent = error instanceof Error ? error.message : 'Could not quote this trade.';
  } finally { quoteButton.disabled = false; }
});

tradeButton.addEventListener('click', async () => {
  const quote = acceptedQuote;
  if (!quote || selected?.migrated || selected?.sample) return;
  const w = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (w.phantom?.solana || w.solana) as { connect?: () => Promise<unknown>; signTransaction?: (tx: unknown) => Promise<unknown> } | undefined;
  if (!provider?.connect || !provider.signTransaction) { tradeStatus.textContent = 'You need a Solana wallet extension to trade.'; return; }
  tradeButton.disabled = true;
  quoteButton.disabled = true;
  try {
    const { executeDevnetTrade } = await import('./trade');
    const wallet = await provider.connect() as { publicKey: import('@solana/web3.js').PublicKey };
    tradeStatus.textContent = 'Rechecking the quote. Your wallet will show the swap.';
    const signedWallet = { publicKey: wallet.publicKey, signTransaction: provider.signTransaction.bind(provider) } as Parameters<typeof executeDevnetTrade>[0];
    const signature = await executeDevnetTrade(signedWallet, rpcUrl, quote);
    tradeStatus.textContent = `Swap confirmed: ${signature}`;
    toast(`<span class="radar"></span><span>Swap confirmed</span>`);
    if (selected) { void refreshLive(selected.mint); if (quote.side === 'buy') tradeStatus.innerHTML = `Swap confirmed. <a href="#/portfolio">Hold it privately in your Privacy Rings balance ↗</a>`; }
    clearTradeQuote();
    if (configs) await loadMarket(configs);
  } catch (error) {
    clearTradeQuote();
    tradeStatus.textContent = error instanceof Error ? error.message : 'Swap failed.';
  } finally { quoteButton.disabled = false; }
});

// Fetch the chart code in the background so token pages open with it ready.
setTimeout(() => { chartModule ??= import('./ui/chart'); }, 2500);
$('chart-tf').addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-tf]');
  if (!b || !selected) return;
  chartTf = Number(b.dataset.tf);
  void renderChart(selected);
});
document.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach((button) => button.addEventListener('click', () => {
  const side = document.querySelector<HTMLInputElement>(`input[name="trade-side"][value="${button.dataset.jump}"]`)!;
  if (!side.checked) { side.checked = true; side.dispatchEvent(new Event('input', { bubbles: true })); }
  $('trade-panel').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  setTimeout(() => $<HTMLInputElement>('trade-amount').focus({ preventScroll: true }), 400);
}));
$('chart-mode').addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-mode]');
  if (!b || !selected) return;
  chartMode = b.dataset.mode === 'price' ? 'price' : 'mcap';
  void renderChart(selected);
});
$('chart-style').addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-style]');
  if (!b || !selected) return;
  chartStyle = b.dataset.style === 'line' ? 'line' : 'candles';
  void renderChart(selected);
});
$('chart-cur').addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-cur]');
  if (!b || !selected) return;
  chartCur = b.dataset.cur === 'sol' ? 'sol' : 'usd';
  renderToken(selected.mint);
});

/** Mainnet SOL/USD, only to show devnet amounts in dollar terms. Falls back to SOL if unavailable. */
async function loadSolPrice() {
  try {
    const response = await fetch('/api/sol-price', { signal: AbortSignal.timeout(6000) });
    const json = response.ok ? await response.json() as { usd?: number } : null;
    if (json?.usd && json.usd > 1) {
      const changed = solUsd === null;
      solUsd = json.usd;
      $('sol-chip').textContent = `$${json.usd.toFixed(2)}`;
      if (changed) render();
    }
  } catch { /* keep showing SOL */ }
  if (solUsd === null) $('sol-chip').textContent = '—';
}
void loadSolPrice();
setInterval(loadSolPrice, 60_000);
document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((t) => { const on = t === tab; t.classList.toggle('active', on); t.setAttribute('aria-selected', String(on)); });
  document.querySelectorAll<HTMLElement>('[data-tab-panel]').forEach((p) => { p.hidden = p.dataset.tabPanel !== tab.dataset.tab; });
  if (tab.dataset.tab === 'bubbles' && selected) renderBubbles(selected);
}));

// ---------- Market data ----------

async function loadConfigs() {
  try {
    const response = await fetch(`/${NETWORK}-configs.json`, { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('No configs');
    const data = await response.json() as ConfigFile;
    if (data.network !== NETWORK || data.creatorFeeShare !== 80 || !['2', '3', '4'].every((fee) => typeof data.configs?.[fee] === 'string')) throw new Error('Bad configs');
    configs = data;
    $<HTMLButtonElement>('deploy-button').disabled = false;
    $('deploy-status').textContent = `${NET_LABEL} configs verified. Connect a wallet when you are ready.`;
    // Static snapshot paints the market at once; the live index and chain upgrade it.
    await Promise.all([loadIndex(true, `/${NETWORK}-index.json`), loadIndex(true), loadMarket(data)]);
  } catch {
    marketState = 'error';
    render();
  }
}

async function loadMarket(data: ConfigFile) {
  try {
    const { listVerifiedPools } = await import('./chain');
    chainPools = await listVerifiedPools(rpcUrl, data) as ChainPool[];
    marketState = 'ready';
  } catch {
    if (!chainPools.length) marketState = 'error';
  }
  render();
  // A failed live read may finish before the index; let the index decide the final state.
}

async function loadIndex(first = false, url = '/api/index') {
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
    const snapshot = await response.json() as { network: string; indexedAt: string; market?: ChainPool[]; pools: IndexedPool[] };
    if (snapshot.network !== NETWORK || !Array.isArray(snapshot.pools) || !Number.isFinite(Date.parse(snapshot.indexedAt))) return;
    // Never replace a newer snapshot with an older one.
    if (indexedAt && Date.parse(snapshot.indexedAt) < Date.parse(indexedAt)) return;
    indexedAt = snapshot.indexedAt;
    indexedPools = new Map(snapshot.pools.filter((item) => item.pool && item.mint && /^\d+$/.test(item.quoteVolumeLamports) && Array.isArray(item.recentTrades)).map((item) => [item.pool, item]));
    const fresh: Array<{ symbol: string; side: string; sol: number }> = [];
    for (const pool of indexedPools.values()) for (const t of pool.recentTrades) {
      if (!seenSignatures.has(t.signature) && !first) fresh.push({ symbol: snapshot.market?.find((m) => m.pool === pool.pool)?.symbol || 'Token', side: t.side, sol: Number(t.quoteAmountLamports) / 1e9 });
      seenSignatures.add(t.signature);
    }
    fresh.slice(0, 3).forEach((f) => toast(`<span class="radar"></span><span><b>${escapeHtml(f.symbol)}</b> ${f.side === 'buy' ? 'bought' : 'sold'} · ${fmt(f.sol)} SOL</span>`));
    if (configs && Array.isArray(snapshot.market) && !chainPools.length) {
      const known = new Map<string, { fee: number; share: number }>([
        ...Object.entries(configs.configs).map(([fee, address]): [string, { fee: number; share: number }] => [address, { fee: Number(fee), share: 80 }]),
        ...Object.entries(configs.earlyConfigs || {}).map(([fee, address]): [string, { fee: number; share: number }] => [address, { fee: Number(fee), share: 80 }]),
        ...Object.entries(configs.legacyConfigs || {}).map(([fee, address]): [string, { fee: number; share: number }] => [address, { fee: Number(fee), share: 30 }]),
      ]);
      chainPools = snapshot.market.filter((pool) => {
        const expected = known.get(pool.config);
        return expected?.fee === pool.fee && expected.share === pool.creatorFeeShare && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool.mint) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool.pool) && typeof pool.migrated === 'boolean' && Number.isFinite(pool.progress);
      });
      if (chainPools.length) marketState = 'ready';
    }
    render();
  } catch { /* The live chain read can still fill the market. */ }
}


// ---------- Launch on devnet ----------

async function readMetadata(url: string, name: string, symbol: string, description: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('Metadata URL must use HTTPS.');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Metadata URL returned ${response.status}.`);
  const metadata = await response.json() as Record<string, unknown>;
  if (metadata.name !== name || metadata.symbol !== symbol || metadata.description !== description) throw new Error('Metadata name, ticker or description does not match the form.');
  if (typeof metadata.image !== 'string' || !metadata.image.startsWith('https://')) throw new Error('Metadata must include a public HTTPS image URL.');
}

async function hostMetadata(provider: { signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> }, wallet: { publicKey: { toString(): string } }, name: string, symbol: string, description: string) {
  if (!provider.signMessage) throw new Error('This wallet cannot sign messages. Use one that can, or paste your own hosted metadata URL.');
  const file = $<HTMLInputElement>('token-image').files?.[0];
  if (!file || file.size > 2_000_000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP picture under 2 MB.');
  const hash = async (value: ArrayBuffer | string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value))).map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const imageHash = await hash(await file.arrayBuffer());
  const website = $<HTMLInputElement>('token-website').value.trim();
  const twitter = $<HTMLInputElement>('token-x').value.trim();
  const telegram = $<HTMLInputElement>('token-telegram').value.trim();
  const details = { name, symbol, description, website, twitter, telegram, imageHash };
  const timestamp = Date.now();
  const message = `Noxmint token metadata\n${timestamp}\n${await hash(JSON.stringify(details))}`;
  const signed = await provider.signMessage(new TextEncoder().encode(message), 'utf8');
  const signature = signed instanceof Uint8Array ? signed : signed.signature;
  if (!(signature instanceof Uint8Array) || signature.length !== 64) throw new Error('Wallet returned an invalid message signature.');
  const form = new FormData();
  for (const [key, value] of Object.entries({ name, symbol, description, website, twitter, telegram, timestamp: String(timestamp), wallet: wallet.publicKey.toString(), signature: btoa(String.fromCharCode(...signature)) })) form.set(key, value);
  form.set('image', file);
  const response = await fetch('/api/metadata', { method: 'POST', body: form });
  const result = await response.json().catch(() => ({})) as { uri?: string; error?: string };
  if (!response.ok || !result.uri) throw new Error(result.error || `Metadata hosting failed (${response.status}).`);
  $<HTMLInputElement>('metadata-uri').value = result.uri;
  return result.uri;
}

$('deploy-button').addEventListener('click', async () => {
  if (!configs) return;
  const status = $('deploy-status');
  const button = $<HTMLButtonElement>('deploy-button');
  const name = $<HTMLInputElement>('token-name').value.trim();
  const symbol = $<HTMLInputElement>('token-symbol').value.trim().toUpperCase();
  const description = $<HTMLTextAreaElement>('token-description').value.trim();
  let metadataUri = $<HTMLInputElement>('metadata-uri').value.trim();
  const feeValue = Number((document.querySelector('input[name="fee"]:checked') as HTMLInputElement)?.value);
  if (!name || !/^[A-Z0-9]{1,10}$/.test(symbol) || !description || ![2, 3, 4].includes(feeValue)) { status.textContent = 'Fill in a name, ticker, description and fee first.'; return; }
  const w = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (w.phantom?.solana || w.solana) as { connect?: () => Promise<unknown>; signTransaction?: (tx: unknown) => Promise<unknown>; signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> } | undefined;
  if (!provider?.connect || !provider.signTransaction) { status.textContent = IS_MAINNET ? 'You need a Solana wallet extension.' : 'You need a Solana wallet extension set to devnet.'; return; }
  button.disabled = true;
  try {
    const wallet = await provider.connect() as { publicKey: import('@solana/web3.js').PublicKey };
    if (!metadataUri) { status.textContent = 'Approve the metadata message in your wallet…'; metadataUri = await hostMetadata(provider, wallet, name, symbol, description); }
    status.textContent = 'Checking the hosted metadata…';
    await readMetadata(metadataUri, name, symbol, description);
    const fee = feeValue as Fee;
    status.textContent = 'Verifying the on-chain config…';
    const { launchOnDevnet } = await import('./chain');
    const signedWallet = { publicKey: wallet.publicKey, signTransaction: provider.signTransaction.bind(provider) } as Parameters<typeof launchOnDevnet>[0];
    const firstBuySol = Number($<HTMLInputElement>('dev-buy').value.trim() || 0);
    if (!Number.isFinite(firstBuySol) || firstBuySol < 0) throw new Error('Enter a valid first buy in SOL, or leave it empty.');
    status.textContent = firstBuySol > 0 ? `Your wallet will show the launch transaction with your ${firstBuySol} SOL first buy.` : 'Your wallet will show the launch transaction.';
    const result = await launchOnDevnet(signedWallet, { name, symbol, metadataUri, fee, configAddress: configs.configs[String(fee)], firstBuySol }, rpcUrl);
    status.textContent = `Launched. Mint ${result.mint}`;
    toast(`<span class="radar"></span><span><b>${escapeHtml(symbol)}</b> is live${IS_MAINNET ? '' : ' on devnet'}</span>`, 8000);
    await loadMarket(configs);
    location.hash = `#/token/${encodeURIComponent(result.mint)}`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Launch failed.';
  } finally { button.disabled = false; }
});

// ---------- Noxmint fee claimer ----------

type FeeScan = Awaited<ReturnType<typeof import('./partner-fees.mjs')['scanPartnerFees']>>;
let feeScan: { claimer: string; scan: FeeScan; at: number } | null = null;
let feeLoading = false;
const feeClaimer = () => (configs as (ConfigFile & { operator?: string }) | null)?.operator || '';

async function loadFees() {
  if (feeLoading || !configs || !feeClaimer()) return;
  feeLoading = true;
  try {
    const [{ scanPartnerFees }, { Connection }] = await Promise.all([import('./partner-fees.mjs'), import('@solana/web3.js')]);
    feeScan = { claimer: feeClaimer(), scan: await scanPartnerFees(new Connection(rpcUrl, 'confirmed'), configs, feeClaimer()), at: Date.now() };
  } catch (error) {
    $('fees-status').textContent = error instanceof Error ? error.message : 'Could not read fees.';
  }
  feeLoading = false;
  if (currentPage.startsWith('fees')) renderFees();
}

function renderFees() {
  if (!configs) { $('fees-status').textContent = 'Loading configs…'; return; }
  const claimer = feeClaimer();
  $('fees-claimer').textContent = claimer ? short(claimer) : '—';
  const isClaimer = !!connectedWallet && connectedWallet === claimer;
  $('fees-claimer-sub').textContent = !connectedWallet ? 'connect it to claim' : isClaimer ? 'connected' : 'a different wallet is connected';
  if (!feeScan || Date.now() - feeScan.at > 60_000) void loadFees();
  if (!feeScan) return;
  const { curve, lp } = feeScan.scan;
  const sum = (list: Array<{ sol: number }>) => list.reduce((s, x) => s + x.sol, 0);
  const curveUnclaimed = sum(curve), lpUnclaimed = sum(lp), claimed = curve.reduce((s, c) => s + c.claimedSol, 0), total = curve.reduce((s, c) => s + c.totalSol, 0);
  $('fees-curve').textContent = money(curveUnclaimed);
  $('fees-curve-sub').textContent = `${curve.length} pool${curve.length === 1 ? '' : 's'}`;
  $('fees-lp').textContent = money(lpUnclaimed);
  $('fees-lp-sub').textContent = `${lp.length} locked position${lp.length === 1 ? '' : 's'}${lp.some((p) => p.tokens > 0) ? ` + ${amount(lp.reduce((s, p) => s + p.tokens, 0))} tokens` : ''}`;
  $('fees-claimed').textContent = money(claimed);
  $('fees-total').textContent = money(total);
  const name = (mint: string) => { const l = realLaunches().find((x) => x.mint === mint); return l ? `<a href="#/token/${encodeURIComponent(mint)}"><b>${escapeHtml(l.symbol)}</b></a>` : `<span class="mono">${short(mint)}</span>`; };
  $('fees-rows').innerHTML = [
    ...curve.map((c) => `<tr><td>${name(c.mint)}</td><td class="faint">Curve${c.migrated ? ' · graduated' : ''}</td><td>${fmt(c.sol, 6)} SOL</td><td>${fmt(c.claimedSol, 6)} SOL</td><td>${fmt(c.totalSol, 6)} SOL</td></tr>`),
    ...lp.map((p) => `<tr><td>${name(p.mint)}</td><td class="faint">Locked LP</td><td>${fmt(p.sol, 6)} SOL${p.tokens > 0 ? ` + ${amount(p.tokens)}` : ''}</td><td class="faint">—</td><td class="faint">—</td></tr>`),
  ].join('') || '<tr><td colspan="5" class="faint">No Noxmint pools under configs this wallet claims for.</td></tr>';
  const claimable = curve.some((c) => c.sol > 0) || lp.some((p) => p.sol > 0 || p.tokens > 0);
  $<HTMLButtonElement>('fees-claim-all').disabled = !isClaimer || !claimable;
  $('fees-status').textContent = `Read from ${NET} ${ago(feeScan.at)}.${!isClaimer ? ' Connect the fee claimer wallet to claim.' : claimable ? ' Claim all asks your wallet to sign one transaction per pool or position.' : ' Nothing to claim right now.'}`;
}

$('fees-refresh').addEventListener('click', () => { feeScan = null; renderFees(); });
$('fees-claim-all').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('fees-claim-all');
  const status = $('fees-status');
  const w = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (w.phantom?.solana || w.solana) as { connect?: () => Promise<{ publicKey: import('@solana/web3.js').PublicKey }>; signAllTransactions?: <T>(txs: T[]) => Promise<T[]>; signTransaction?: <T>(tx: T) => Promise<T> } | undefined;
  if (!provider?.connect || !provider.signTransaction || !feeScan) return;
  button.disabled = true;
  try {
    const wallet = await provider.connect();
    if (wallet.publicKey.toBase58() !== feeClaimer()) throw new Error('Connect the fee claimer wallet to claim.');
    const [{ buildPartnerClaims }, { Connection }] = await Promise.all([import('./partner-fees.mjs'), import('@solana/web3.js')]);
    const connection = new Connection(rpcUrl, 'confirmed');
    const claims = await buildPartnerClaims(connection, feeScan.scan, feeClaimer());
    if (!claims.length) throw new Error('Nothing to claim right now.');
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
    for (const c of claims) { c.tx.recentBlockhash = blockhash; c.tx.feePayer = wallet.publicKey; }
    status.textContent = `Approve ${claims.length} claim${claims.length === 1 ? '' : 's'} in your wallet…`;
    const signed = provider.signAllTransactions ? await provider.signAllTransactions(claims.map((c) => c.tx)) : await Promise.all(claims.map((c) => provider.signTransaction!(c.tx)));
    let done = 0, sol = 0;
    for (const [i, tx] of signed.entries()) {
      const simulation = await connection.simulateTransaction(tx);
      if (simulation.value.err) throw new Error(`${claims[i].label} simulation failed: ${JSON.stringify(simulation.value.err)}`);
      const signature = await connection.sendRawTransaction(tx.serialize());
      const confirmation = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
      if (confirmation.value.err) throw new Error(`${claims[i].label} failed: ${JSON.stringify(confirmation.value.err)}`);
      done++; sol += claims[i].sol;
    }
    toast(`<span class="radar"></span><span>Claimed ${fmt(sol, 4)} SOL in Noxmint fees</span>`);
    feeScan = null;
    renderFees();
    status.textContent = `Claimed ${done} of ${claims.length}. Refreshing…`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Claim failed.';
    button.disabled = false;
  }
});

// ---------- First buy estimate ----------

function renderDevBuy() {
  const input = $<HTMLInputElement>('dev-buy');
  const sol = Number(input.value.trim() || 0);
  const fee = Number((document.querySelector('input[name="fee"]:checked') as HTMLInputElement | null)?.value || 3);
  const est = $('dev-buy-est');
  if (!Number.isFinite(sol) || sol <= 0) {
    est.textContent = input.value.trim() && !(sol >= 0) ? 'Enter an amount in SOL' : 'No first buy';
    $('receipt-raised').textContent = '0 SOL';
    $('receipt-progress').style.setProperty('--p', '0');
    return;
  }
  const { tokens } = curveBuy(sol, 0, fee, 'pump');
  est.textContent = `≈ ${amount(tokens)} tokens · ${((tokens / SUPPLY) * 100).toFixed(2)}% of supply${solUsd ? ` · ${usd(sol * solUsd)}` : ''}`;
  const net = sol * (1 - fee / 100);
  $('receipt-raised').textContent = `${fmt(net, 2)} SOL`;
  $('receipt-progress').style.setProperty('--p', String(Math.min(1, net / graduationSol('pump'))));
}
$('dev-buy').addEventListener('input', renderDevBuy);
document.querySelectorAll('input[name="fee"]').forEach((el) => el.addEventListener('change', renderDevBuy));
$('dev-buy-presets').addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-dev]');
  if (!b) return;
  $<HTMLInputElement>('dev-buy').value = b.dataset.dev === '0' ? '' : b.dataset.dev!;
  renderDevBuy();
});

// ---------- Private balance (Privacy Rings) ----------

type PrivacyModule = typeof import('./privacy');
type PublicHolding = { amount: bigint; decimals: number; account?: string };
let priv: import('./privacy').PrivateSession | null = null;
let privacyModule: PrivacyModule | null = null;
let privPublic = new Map<string, PublicHolding>();
let privBusy = false;

const privAction = () => ((document.querySelector('input[name="priv-action"]:checked') as HTMLInputElement | null)?.value || 'deposit') as 'deposit' | 'send' | 'withdraw';
const isSol = (mint: string) => mint === privacyModule?.SOL_MINT;
function assetInfo(mint: string) {
  if (isSol(mint)) return { symbol: 'SOL', name: 'Solana', decimals: 9 };
  const launch = realLaunches().find((l) => l.mint === mint);
  return { symbol: launch?.symbol || short(mint), name: launch?.name || 'Token', decimals: privPublic.get(mint)?.decimals ?? 6 };
}
function toUnits(text: string, decimals: number) {
  const clean = text.trim().replace(/,/g, '');
  if (!/^\d*(\.\d*)?$/.test(clean) || clean === '' || clean === '.') return null;
  const [whole, frac = ''] = clean.split('.');
  if (frac.length > decimals) return null;
  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
function fromUnits(raw: bigint, decimals: number, digits = 4) {
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const frac = (raw % base).toString().padStart(decimals, '0').slice(0, digits).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const json = await response.json() as { result?: T; error?: { message: string } };
  if (json.error || json.result === undefined) throw new Error(json.error?.message || `${method} failed`);
  return json.result;
}

/** Public SOL and SPL balances, so Move in knows what can be deposited and from which token account. */
async function loadPublicHoldings(owner: string) {
  const next = new Map<string, PublicHolding>();
  const lamports = await rpc<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]);
  if (privacyModule) next.set(privacyModule.SOL_MINT, { amount: BigInt(lamports.value), decimals: 9 });
  type Parsed = { value: Array<{ pubkey: string; account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } } } }> };
  const tokens = await rpc<Parsed>('getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  for (const { pubkey, account } of tokens.value) {
    const { mint, tokenAmount } = account.data.parsed.info;
    const amount = BigInt(tokenAmount.amount);
    // A deposit draws from one token account, so use the largest one for this mint.
    if (amount > (next.get(mint)?.amount ?? -1n)) next.set(mint, { amount, decimals: tokenAmount.decimals, account: pubkey });
  }
  privPublic = next;
}

function renderPrivate() {
  const section = $('priv');
  section.hidden = !priv;
  if (!priv || !privacyModule) return;
  const held = priv.holdings();
  const privateByMint = new Map(held.map((h) => [h.mint, h.amount]));
  const known = new Set(realLaunches().map((l) => l.mint));
  const mints = [privacyModule.SOL_MINT, ...new Set([...held.map((h) => h.mint), ...[...privPublic.keys()].filter((m) => known.has(m))])].filter((m, i, a) => a.indexOf(m) === i);

  // Summary card
  const solPrivate = privateByMint.get(privacyModule.SOL_MINT) ?? 0n;
  const tokenCount = held.filter((h) => !isSol(h.mint)).length;
  $('private-balance').innerHTML = priv.registered ? `${fromUnits(solPrivate, 9)}<span class="unit">SOL${tokenCount ? ` + ${tokenCount} token${tokenCount === 1 ? '' : 's'}` : ''}</span>` : 'Not created yet';
  $('privacy-status').textContent = priv.registered ? 'Open in this browser. Lock it when you are done.' : 'This wallet has no private balance yet. Create one below.';
  $('privacy-read-button').hidden = true;

  // Holdings
  $('priv-holdings').innerHTML = mints.map((mint) => {
    const info = assetInfo(mint);
    const p = privateByMint.get(mint) ?? 0n;
    const pub = privPublic.get(mint)?.amount ?? 0n;
    return `<tr><td><b>${escapeHtml(info.symbol)}</b> <span class="faint">${escapeHtml(info.name)}</span></td><td>${p > 0n ? `<span class="veil-chip">${fromUnits(p, info.decimals)}</span>` : '<span class="faint">0</span>'}</td><td>${fromUnits(pub, info.decimals)}</td></tr>`;
  }).join('');
  $('priv-updated').textContent = `Synced ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  $('priv-register').hidden = priv.registered;

  // Action form
  const action = privAction();
  const choices = action === 'deposit' ? mints.filter((m) => (privPublic.get(m)?.amount ?? 0n) > 0n) : mints.filter((m) => (privateByMint.get(m) ?? 0n) > 0n);
  const select = $<HTMLSelectElement>('priv-asset');
  const current = select.value;
  select.innerHTML = (choices.length ? choices : [privacyModule.SOL_MINT]).map((m) => `<option value="${m}">${escapeHtml(assetInfo(m).symbol)}</option>`).join('');
  if (choices.includes(current)) select.value = current;
  select.dispatchEvent(new Event('change'));
  const mint = select.value;
  const info = assetInfo(mint);
  const available = action === 'deposit' ? (privPublic.get(mint)?.amount ?? 0n) : (privateByMint.get(mint) ?? 0n);
  $('priv-unit').textContent = info.symbol;
  $('priv-avail').textContent = `${fromUnits(available, info.decimals)} ${info.symbol}`;
  $('priv-recipient-field').hidden = action === 'deposit';
  $<HTMLInputElement>('priv-recipient').placeholder = action === 'withdraw' ? `Your wallet (${short(priv.owner)})` : 'A wallet with a private balance';
  $('priv-hint').textContent = {
    deposit: 'Moves tokens from your public wallet into your encrypted balance. The deposit itself is public; what you do with it afterwards is not.',
    send: 'Pays another private balance. The amount, the token and who you paid stay encrypted on-chain.',
    withdraw: 'Moves tokens back to a public address. The amount and the address you send to are visible on-chain.',
  }[action];
  const label = { deposit: 'Move in', send: 'Send privately', withdraw: 'Move out' }[action];
  const submit = $<HTMLButtonElement>('priv-submit');
  submit.textContent = !priv.registered ? 'Create your private balance first' : choices.length ? label : action === 'deposit' ? 'Nothing to move in' : 'Nothing private yet';
  submit.disabled = privBusy || !priv.registered || !choices.length;

  // Activity
  const rows = priv.activity();
  const kinds: Record<string, string> = { deposit: 'Moved in', privateTransfer: 'Private transfer', publicWithdrawal: 'Moved out', split: 'Split', merge: 'Merged', ringEntry: 'Ring entry' };
  $('priv-activity').innerHTML = rows.length ? rows.map((r) => {
    const i = assetInfo(r.mint);
    const dir = r.kind === 'privateTransfer' ? (r.direction === 'inbound' ? ' received' : r.direction === 'outbound' ? ' sent' : ' to yourself') : '';
    return `<div class="priv-row"><span>${kinds[r.kind] || r.kind}${dir}</span><b>${fromUnits(r.amount, i.decimals)} ${escapeHtml(i.symbol)}</b><a class="mono faint" href="${solscan('tx', r.signature)}" target="_blank" rel="noopener noreferrer">${short(r.signature)} ↗</a></div>`;
  }).join('') : '<p class="faint" style="margin: 0; font-size: 13px">No private activity yet.</p>';
}

function phantomProvider() {
  const w = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  return (w.phantom?.solana || w.solana) as { connect?: () => Promise<{ publicKey: import('@solana/web3.js').PublicKey }>; signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> } | undefined;
}

$('privacy-read-button').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('privacy-read-button');
  const status = $('privacy-status');
  const provider = phantomProvider();
  if (!provider?.connect || !provider.signMessage) { status.textContent = 'You need a Solana wallet that can sign messages.'; return; }
  button.disabled = true;
  try {
    const connected = await provider.connect();
    status.textContent = 'Approve the key message in your wallet. It only unlocks your private balance in this browser.';
    privacyModule ??= await import('./privacy');
    priv = await privacyModule.openPrivateSession({ publicKey: connected.publicKey, signMessage: provider.signMessage.bind(provider) }, rpcUrl, `${location.origin}/api/spr`);
    status.textContent = 'Reading balances…';
    await loadPublicHoldings(priv.owner);
    renderPrivate();
    $('priv').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Private balance could not be opened.';
  } finally { button.disabled = false; }
});

function lockPrivate() {
  priv?.close();
  priv = null;
  $('priv').hidden = true;
  $('private-balance').innerHTML = '<span class="veil">Encrypted</span>';
  $('privacy-status').textContent = 'Locked. Sign one message to open it again.';
  $('privacy-read-button').hidden = false;
}
$('priv-lock').addEventListener('click', lockPrivate);
addEventListener('noxmint:wallet', () => { if (priv && connectedWallet && connectedWallet !== priv.owner) lockPrivate(); });

document.querySelectorAll('input[name="priv-action"]').forEach((el) => el.addEventListener('input', () => { $<HTMLInputElement>('priv-amount').value = ''; $('priv-status').textContent = ''; renderPrivate(); }));
$('priv-asset').addEventListener('change', () => {
  if (!priv) return;
  const mint = $<HTMLSelectElement>('priv-asset').value;
  const info = assetInfo(mint);
  const held = new Map(priv.holdings().map((h) => [h.mint, h.amount]));
  const available = privAction() === 'deposit' ? (privPublic.get(mint)?.amount ?? 0n) : (held.get(mint) ?? 0n);
  $('priv-unit').textContent = info.symbol;
  $('priv-avail').textContent = `${fromUnits(available, info.decimals)} ${info.symbol}`;
});
$('priv-max').addEventListener('click', () => {
  if (!priv) return;
  const mint = $<HTMLSelectElement>('priv-asset').value;
  const info = assetInfo(mint);
  const held = new Map(priv.holdings().map((h) => [h.mint, h.amount]));
  let available = privAction() === 'deposit' ? (privPublic.get(mint)?.amount ?? 0n) : (held.get(mint) ?? 0n);
  if (privAction() === 'deposit' && isSol(mint)) available = available > 10_000_000n ? available - 10_000_000n : 0n; // keep 0.01 SOL for fees
  $<HTMLInputElement>('priv-amount').value = fromUnits(available, info.decimals, info.decimals).replace(/,/g, '');
});

$('priv-register-button').addEventListener('click', async () => {
  if (!priv || privBusy) return;
  const button = $<HTMLButtonElement>('priv-register-button');
  privBusy = true; button.disabled = true;
  $('priv-status').textContent = 'Approve the registration in your wallet…';
  try {
    const signature = await priv.register();
    toast('<span class="radar"></span><span>Private balance created</span>');
    $('priv-status').innerHTML = signature ? `Created. <a href="${solscan('tx', signature)}" target="_blank" rel="noopener noreferrer">View on Solscan ↗</a>` : 'This wallet was already registered.';
  } catch (error) {
    $('priv-status').textContent = error instanceof Error ? error.message : 'Registration failed.';
  } finally { privBusy = false; button.disabled = false; renderPrivate(); }
});

$('priv-submit').addEventListener('click', async () => {
  if (!priv || privBusy) return;
  const action = privAction();
  const mint = $<HTMLSelectElement>('priv-asset').value;
  const info = assetInfo(mint);
  const amount = toUnits($<HTMLInputElement>('priv-amount').value, info.decimals);
  const status = $('priv-status');
  if (!amount || amount <= 0n) { status.textContent = `Enter an amount of ${info.symbol}.`; return; }
  const held = new Map(priv.holdings().map((h) => [h.mint, h.amount]));
  const available = action === 'deposit' ? (privPublic.get(mint)?.amount ?? 0n) : (held.get(mint) ?? 0n);
  if (amount > available) { status.textContent = `You have ${fromUnits(available, info.decimals)} ${info.symbol} available.`; return; }
  let recipient = $<HTMLInputElement>('priv-recipient').value.trim();
  if (action === 'withdraw' && !recipient) recipient = priv.owner;
  if (action !== 'deposit' && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(recipient)) { status.textContent = 'Enter a valid Solana address.'; return; }
  privBusy = true;
  renderPrivate();
  status.textContent = action === 'deposit' ? 'Building the deposit. Approve it in your wallet…' : 'Building the private transaction and its proof. This takes a few seconds, then your wallet asks you to approve…';
  try {
    const signature = action === 'deposit'
      ? await priv.deposit(mint, amount, privPublic.get(mint)?.account)
      : action === 'send' ? await priv.send(recipient, mint, amount) : await priv.withdraw(recipient, mint, amount);
    await loadPublicHoldings(priv.owner);
    $<HTMLInputElement>('priv-amount').value = '';
    toast(`<span class="radar"></span><span>${{ deposit: 'Moved into', send: 'Sent from', withdraw: 'Moved out of' }[action]} your private balance</span>`);
    status.innerHTML = `Confirmed on devnet. <a href="${solscan('tx', signature)}" target="_blank" rel="noopener noreferrer">View on Solscan ↗</a>`;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The private transaction failed.';
    status.textContent = /RECIPIENT_NOT_REGISTERED/.test(message) ? 'That wallet has no private balance yet, so it cannot receive a private transfer. Use Move out to send to a public address.' : message;
  } finally { privBusy = false; renderPrivate(); }
});

// ---------- Boot ----------

applyNetworkText();

document.querySelectorAll<HTMLCanvasElement>('canvas[data-hero]').forEach((canvas) => {
  const scene = canvas.dataset.hero;
  if (scene === 'discover') mountDiscoverScene(canvas, () => allLaunches().map((l) => (l.migrated ? 1 : l.progress)));
  else if (scene === 'launch') mountLaunchScene(canvas);
  else if (scene === 'portfolio') mountPortfolioScene(canvas);
  else if (scene === 'how') mountHowScene(canvas);
  else mountHero(canvas, false);
});
requestAnimationFrame(() => $('home-hero').classList.add('hero-ready'));
const header = $('site-header');
addEventListener('scroll', () => header.classList.toggle('scrolled', scrollY > 8), { passive: true });
$('market-search').addEventListener('input', renderDiscover);
$('market-sort').addEventListener('change', renderDiscover);
document.querySelectorAll<HTMLSelectElement>('select').forEach(enhanceSelect);
document.addEventListener('click', (event) => {
  const star = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-watch]');
  if (!star) return;
  event.preventDefault();
  toggleWatch(star.dataset.watch!);
  render();
});
$('tk-star').addEventListener('click', () => { if (!selected) return; toggleWatch(selected.mint); toast(`<span>${watchlist.has(selected.mint) ? 'Added to' : 'Removed from'} your watchlist</span>`); renderToken(selected.mint); });
document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => button.addEventListener('click', () => {
  marketFilter = button.dataset.filter as typeof marketFilter;
  document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((b) => { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
  renderDiscover();
}));
addEventListener('noxmint:wallet', () => { if (currentPage.startsWith('portfolio')) renderPortfolio(); if (currentPage.startsWith('fees')) renderFees(); });
addEventListener('hashchange', route);
initLaunchForm();
initWallet(rpcUrl);
renderRows();
route();
void loadConfigs();
setInterval(() => { samples = pickSamples(); void loadIndex(); }, 60_000);
