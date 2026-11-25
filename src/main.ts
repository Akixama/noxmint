import { Buffer } from 'buffer';
import type { TradeQuote } from './trade';
import { mountHero } from './ui/hero';
import { mountDiscoverScene, mountHowScene, mountLaunchScene, mountPortfolioScene } from './ui/scenes';
import { ago, amount, artSquare, badge, compact, countUp, escapeHtml, fmt, miniCurve, moonDisc, moonPath, short, tiny, tokenHue, toast, usd } from './ui/kit';
import { SUPPLY, curveBuy, curveMcap, curveSell, isNew, raisedSol, sampleDataOn, sampleLaunches, type Launch, type Trade } from './ui/data';
import type { ChartMode, ChartStyle, PriceChart } from './ui/chart';
import { connectedWallet, initLaunchForm, initWallet } from './ui/forms';
import { enhanceSelect } from './ui/select';

// Solana and Meteora SDK modules expect Buffer in browser globals.
(globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;

type Fee = 2 | 3 | 4;
type ConfigFile = { network: 'devnet'; creatorFeeShare: 80; configs: Record<string, string>; legacyConfigs?: Record<string, string> };
type ChainPool = { mint: string; name: string; symbol: string; pool: string; creator: string; config: string; fee: Fee; creatorFeeShare: 30 | 80; progress: number; migrated: boolean };
type IndexedPool = { pool: string; mint: string; tradeCount: number; quoteVolumeLamports: string; complete: boolean; recentTrades: Array<{ signature: string; side: 'buy' | 'sell'; baseAmountRaw: string; quoteAmountLamports: string; blockTime?: number }> };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const rpcUrl = import.meta.env.VITE_SOLANA_RPC_URL || (location.protocol === 'https:' ? `${location.origin}/api/rpc` : 'https://api.devnet.solana.com');
const NOXTEST_MINT = 'CaaJd7pMLWFfE1QBYDcGaY5toKSVSE6M33XqaUEYedGW';

let configs: ConfigFile | null = null;
let chainPools: ChainPool[] = [];
let indexedAt = '';
let indexedPools = new Map<string, IndexedPool>();
let samples = sampleLaunches();
let marketState: 'loading' | 'ready' | 'error' = 'loading';
let marketFilter: 'all' | 'new' | 'live' | 'graduated' = 'all';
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

// ---------- Data ----------

function realLaunches(): Launch[] {
  return chainPools.map((pool) => {
    const indexed = indexedPools.get(pool.pool);
    const trades: Trade[] = indexed && indexed.mint === pool.mint
      ? indexed.recentTrades.map((t) => ({ side: t.side, tokens: Number(t.baseAmountRaw) / 1e6, sol: Number(t.quoteAmountLamports) / 1e9, time: t.blockTime ? t.blockTime * 1000 : undefined, signature: t.signature, sample: false }))
      : [];
    const times = trades.map((t) => t.time).filter((t): t is number => !!t);
    return {
      ...pool,
      sample: false,
      indexed: !!indexed,
      trades,
      createdAt: times.length ? Math.min(...times) : undefined,
      volumeSol: indexed ? Number(indexed.quoteVolumeLamports) / 1e9 : undefined,
      tradeCount: indexed?.tradeCount,
      image: pool.mint === NOXTEST_MINT ? '/devnet-test/mark.svg' : undefined,
      description: pool.mint === NOXTEST_MINT
        ? "Noxmint's first devnet launch. It ran the whole path: launch, buys and sells, fee claims and graduation."
        : `Launched on Noxmint devnet with a fixed ${pool.fee}% trading fee.`,
    };
  });
}

function allLaunches() { return [...realLaunches(), ...samples]; }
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
  const raised = l.migrated ? 10 : raisedSol(l);
  const pct = Math.round((l.migrated ? 1 : l.progress) * 100);
  const last = [...l.trades].filter((t) => t.time).sort((a, b) => b.time! - a.time!)[0];
  const avatar = l.image ? `<img src="${encodeURI(l.image)}" alt="" />` : artSquare(l.mint);
  const fresh = isNew(l) ? '<span class="lc-new"><span class="radar" aria-hidden="true"></span>New</span>' : '';
  const stage = l.migrated ? 'Graduated' : hot ? 'Graduating soon' : l.progress === 0 ? 'No trades yet' : 'On the curve';
  el.innerHTML = `
    <div class="lc-head">
      <div class="lc-avatar">${avatar}</div>
      <div class="lc-id">
        <strong>${escapeHtml(l.name)}</strong>
        <span><span class="mono">$${escapeHtml(l.symbol)}</span>${l.createdAt ? ` · ${ago(l.createdAt).replace(' ago', '')}` : ''}${fresh}</span>
      </div>
      <div class="lc-moon" aria-label="${pct}% of the curve filled">${moonDisc(l.migrated ? 1 : l.progress)}<b>${l.migrated ? 'Full' : `${pct}%`}</b></div>
    </div>
    <div class="lc-chart">${miniCurve(l.progress, l.migrated)}<span class="lc-stage">${stage}</span></div>
    <div class="lc-raise"><strong>${fmt(raised, 2)}<span class="unit">SOL</span></strong><span>${l.migrated ? 'moved to DAMM v2' : `${fmt(10 - raised, 2)} SOL to graduate`}</span></div>
    <dl class="lc-stats">
      <div><dt>Volume</dt><dd>${l.volumeSol !== undefined ? fmt(l.volumeSol, 2) : '—'}</dd></div>
      <div><dt>Trades</dt><dd>${l.tradeCount ?? '—'}</dd></div>
      <div><dt>Fee</dt><dd>${l.fee}%</dd></div>
      <div><dt>Creator</dt><dd>${l.creatorFeeShare}%</dd></div>
    </dl>
    <div class="lc-foot">
      ${last ? `<span class="lc-last"><i class="${last.side}"></i>${last.side === 'buy' ? 'Bought' : 'Sold'} ${fmt(last.sol)} SOL · ${ago(last.time!)}</span>` : '<span class="lc-last faint">Waiting for the first trade</span>'}
      ${l.sample ? '<span class="lc-sample">Sample</span>' : '<span class="lc-onchain">On-chain</span>'}
    </div>
    <a class="card-link" href="#/token/${encodeURIComponent(l.mint)}" aria-label="${escapeHtml(l.name)}${l.sample ? ' (sample)' : ''}"></a>`;
  return el;
}

function sortLaunches(list: Launch[], order: string) {
  const by = {
    newest: (a: Launch, b: Launch) => (b.createdAt || 0) - (a.createdAt || 0),
    raised: (a: Launch, b: Launch) => raisedSol(b) - raisedSol(a),
    progress: (a: Launch, b: Launch) => (b.migrated ? -1 : b.progress) - (a.migrated ? -1 : a.progress),
    trades: (a: Launch, b: Launch) => (b.tradeCount || 0) - (a.tradeCount || 0),
  }[order] || (() => 0);
  return [...list].sort((a, b) => (a.sample === b.sample ? by(a, b) : a.sample ? 1 : -1));
}

function renderSampleBanners() {
  const on = sampleDataOn && samples.length > 0;
  document.querySelectorAll<HTMLElement>('[data-sample-banner]').forEach((el) => {
    el.hidden = !on;
    el.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-dasharray="2 2"/></svg><span>Sample data is on. Launches tagged Sample are made up to show how the market looks. They can\'t be traded and never link to the chain.</span>';
  });
}

function renderHome() {
  const real = realLaunches();
  const volume = real.reduce((sum, l) => sum + (l.volumeSol || 0), 0);
  countUp(document.querySelector('[data-count="launches"]')!, real.length, (n) => String(Math.round(n)));
  countUp(document.querySelector('[data-count="volume"]')!, volume, (n) => fmt(n, 2));
  countUp(document.querySelector('[data-count="graduated"]')!, real.filter((l) => l.migrated).length, (n) => String(Math.round(n)));
  $('hero-status').textContent = marketState === 'error' ? 'Devnet read unavailable' : marketState === 'loading' ? 'Reading Solana devnet' : 'Live on Solana devnet';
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
  const counts = { all: all.length, new: all.filter((l) => isNew(l, now)).length, live: all.filter((l) => !l.migrated).length, graduated: all.filter((l) => l.migrated).length };
  for (const [key, value] of Object.entries(counts)) document.querySelector(`[data-filter-count="${key}"]`)!.textContent = String(value);
  countUp($('disc-live'), counts.live, (n) => String(Math.round(n)));
  countUp($('disc-grad'), counts.graduated, (n) => String(Math.round(n)));
  countUp($('disc-new'), counts.new, (n) => String(Math.round(n)));
  const query = $<HTMLInputElement>('market-search').value.trim().toLowerCase();
  const shown = sortLaunches(all.filter((l) => {
    if (marketFilter === 'new' && !isNew(l, now)) return false;
    if (marketFilter === 'live' && l.migrated) return false;
    if (marketFilter === 'graduated' && !l.migrated) return false;
    return !query || [l.name, l.symbol, l.mint].some((v) => v.toLowerCase().includes(query));
  }), $<HTMLSelectElement>('market-sort').value);
  $('market-grid').replaceChildren(...shown.map(card));
  $('market-empty').hidden = shown.length > 0;
  const real = all.filter((l) => !l.sample).length;
  const source = marketState === 'loading' ? 'Reading devnet…' : marketState === 'error' && !real ? 'Devnet read unavailable' : indexedAt ? `Indexed ${ago(Date.parse(indexedAt))}` : 'Live devnet';
  $('market-source').textContent = `${shown.length} launch${shown.length === 1 ? '' : 'es'} · ${real} on-chain · ${source}`;
}

function curveChart(l: Launch) {
  const W = 640, H = 260, L = 48, R = 24, T = 32, B = 36;
  const pw = W - L - R, ph = H - T - B;
  const price = (sol: number) => curveMcap(sol);
  const p0 = price(0), p10 = price(10);
  const X = (sol: number) => L + (sol / 10) * pw;
  const Y = (sol: number) => T + (1 - (price(sol) - p0) / (p10 - p0)) * ph;
  const raised = l.migrated ? 10 : raisedSol(l);
  const pts = (to: number) => Array.from({ length: 61 }, (_, i) => (i / 60) * to).map((s) => `${X(s).toFixed(1)},${Y(s).toFixed(1)}`).join(' ');
  const grid = [0, 2.5, 5, 7.5, 10].map((s) => `<line x1="${X(s)}" y1="${T}" x2="${X(s)}" y2="${T + ph}" stroke="rgba(240,239,234,.06)"/><text x="${X(s)}" y="${H - 12}" text-anchor="middle">${s} SOL</text>`).join('');
  const mx = X(raised), my = Y(raised);
  return `
    <defs><linearGradient id="fillg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f2e9" stop-opacity=".22"/><stop offset="1" stop-color="#f4f2e9" stop-opacity="0"/></linearGradient></defs>
    ${grid}
    <line x1="${L}" y1="${T + ph}" x2="${L + pw}" y2="${T + ph}" stroke="rgba(240,239,234,.14)"/>
    <text x="${L - 8}" y="${T + 4}" text-anchor="end">price</text>
    <polyline points="${pts(10)}" fill="none" stroke="rgba(240,239,234,.22)" stroke-dasharray="3 5"/>
    ${raised > 0 ? `<polygon points="${X(0)},${T + ph} ${pts(raised)} ${mx},${T + ph}" fill="url(#fillg)"/><polyline class="curve-lit" pathLength="1" points="${pts(raised)}" fill="none" stroke="#f4f2e9" stroke-width="2"/>` : ''}
    <line x1="${X(10)}" y1="${T}" x2="${X(10)}" y2="${T + ph}" stroke="rgba(240,239,234,.3)" stroke-dasharray="2 4"/>
    <text x="${X(10) - 6}" y="${T + ph - 8}" text-anchor="end">graduation</text>
    <circle cx="${mx}" cy="${my}" r="16" fill="rgba(244,242,233,.08)"/>
    <circle cx="${mx}" cy="${my}" r="9" fill="#0b0b0d" stroke="rgba(244,242,233,.5)"/>
    <path d="${moonPath(mx, my, 8.5, l.migrated ? 1 : l.progress)}" fill="#f4f2e9"/>
    <text x="${mx > W - 140 ? mx - 18 : mx + 16}" y="${my + (my < T + 30 ? 26 : -14)}" text-anchor="${mx > W - 140 ? 'end' : 'start'}" style="fill: #f0efea">${fmt(raised, 2)} SOL${l.migrated ? ' · complete' : ''}</text>`;
}

const spotMcap = (l: Launch) => curveMcap(l.migrated ? 10 : raisedSol(l));
const showUsd = () => chartCur === 'usd' && solUsd !== null;
/** A SOL amount in the viewer's chosen currency. */
const money = (sol: number) => (showUsd() ? usd(sol * solUsd!) : `${fmt(sol, 2)} SOL`);
const moneyAlt = (sol: number) => (showUsd() ? `${fmt(sol, 2)} SOL` : solUsd ? usd(sol * solUsd) : '');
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
  const candles = priceChart.set(l.trades, { tf, mode: chartMode, style: chartStyle, solUsd: showUsd() ? solUsd : null, migrated: l.migrated, key: l.mint });

  const empty = $('chart-empty');
  empty.hidden = candles.length > 0;
  empty.innerHTML = !l.sample && !l.indexed
    ? '<strong>Waiting for the index</strong><span>Candles appear once the devnet index picks this pool up.</span>'
    : '<strong>No trades yet</strong><span>The chart starts with the first buy.</span>';
  const label = chart.TIMEFRAMES.find((t) => t.sec === tf)?.label || '';
  const bar = ({ '1m': '1 minute', '5m': '5 minutes', '15m': '15 minutes', '1h': '1 hour', '4h': '4 hours' } as Record<string, string>)[label] || label;
  $('chart-caption').textContent = `Each bar is ${bar}${showUsd() ? ` · USD at the mainnet SOL price, $${solUsd!.toFixed(2)}. Devnet SOL has no value` : ''}`;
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
  $('trade-presets').innerHTML = (side === 'buy' ? ['0.1', '0.5', '1', '2'] : ['100K', '1M', '10M']).map((p) => `<button type="button" data-preset="${p}">${p}</button>`).join('');
  const priceSol = curveMcap(raised) / SUPPLY;
  const ok = raw !== '' && Number.isFinite(value) && value > 0;
  const solIn = side === 'buy' ? value : value * priceSol;
  $('trade-pay-usd').textContent = ok && solUsd ? usd(solIn * solUsd) : solUsd ? '$0' : '';
  if (!ok || l.migrated) {
    if (!acceptedQuote) { $('trade-output').textContent = '0'; $('trade-receive-usd').textContent = solUsd ? '$0' : ''; $('trade-minimum').textContent = '—'; $('trade-impact').textContent = '—'; }
    $('trade-estimate-tag').textContent = '';
    updateSwapButton();
    return;
  }
  if (!acceptedQuote) {
    const est = side === 'buy' ? curveBuy(value, raised, l.fee) : curveSell(value, raised, l.fee);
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
  const label = !l ? 'Loading' : l.sample ? "Sample launch · can't trade" : l.migrated ? 'Curve complete' : !configs ? 'Devnet unavailable'
    : !raw || !(Number(raw) > 0) ? 'Enter an amount' : !acceptedQuote ? 'Getting live quote…' : `${tradeSide() === 'buy' ? 'Buy' : 'Sell'} ${l.symbol}`;
  tradeButton.textContent = label;
  tradeButton.disabled = !acceptedQuote || !!l?.sample || !!l?.migrated;
  quoteButton.hidden = !l || l.sample || l.migrated || !configs;
}

function renderChecks(l: Launch) {
  const checks: Array<['pass' | 'info' | 'wait', string, string]> = [
    [l.sample ? 'info' : 'pass', 'Curve config', l.sample ? 'Sample' : 'Verified on-chain'],
    ['pass', 'Supply', '1B fixed · mint revoked'],
    ['pass', 'Trading fee', `${l.fee}% each way, fixed`],
    ['pass', 'Fee split', `${l.creatorFeeShare}% creator · ${100 - l.creatorFeeShare}% Noxmint`],
    [l.migrated ? 'pass' : 'wait', 'Graduation', l.migrated ? 'Done · DAMM v2' : `at 10 SOL · ${Math.round(l.progress * 100)}% there`],
    ['pass', 'LP after graduation', '100% locked forever'],
    ['wait', 'Private holdings', 'In development'],
  ];
  const icon = { pass: '<svg viewBox="0 0 16 16"><path d="m4 8.5 2.5 2.5L12 5.5"/></svg>', wait: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4.5"/></svg>', info: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4.5" stroke-dasharray="2 2"/></svg>' };
  $('checks').innerHTML = checks.map(([kind, label, value]) => `<div class="check ${kind}"><i>${icon[kind]}</i><span>${label}</span><b>${value}</b></div>`).join('');
  $('checks-score').textContent = `${checks.filter((c) => c[0] === 'pass').length} of ${checks.length} in place`;
}

function renderToken(mint: string) {
  const l = findLaunch(mint);
  if (!l) {
    $('trade-title').textContent = marketState === 'loading' ? 'Loading…' : 'Launch not found';
    $('token-meta').replaceChildren();
    $('token-desc').textContent = marketState === 'loading' ? 'Reading devnet.' : 'This mint is not a verified Noxmint launch.';
    return;
  }
  if (selected?.mint !== l.mint) { clearTradeQuote(); $<HTMLInputElement>('trade-amount').value = ''; }
  selected = l;
  document.title = `${l.name} ($${l.symbol}) · Noxmint`;
  $('token-art').innerHTML = artSquare(l.mint, l.image);
  $('trade-title').textContent = l.name;
  $('tk-symbol').textContent = `$${l.symbol}`;
  const meta = $('token-meta');
  meta.replaceChildren(statusBadge(l));
  if (l.sample) meta.append(badge('sample', 'Sample'));
  if (!l.sample) {
    const copy = document.createElement('button');
    copy.type = 'button'; copy.className = 'copy'; copy.setAttribute('aria-label', 'Copy mint address');
    copy.innerHTML = `${short(l.mint)} <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>`;
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(l.mint); copy.firstChild!.textContent = 'Copied '; setTimeout(() => (copy.firstChild!.textContent = `${short(l.mint)} `), 1400); } catch { /* clipboard unavailable */ } });
    meta.append(copy);
  }
  if (l.createdAt) { const age = document.createElement('span'); age.textContent = `launched ${ago(l.createdAt)}`; meta.append(age); }
  $('token-desc').textContent = l.description;
  $('token-links').innerHTML = l.sample ? '' : `<a class="button button-quiet button-small" href="https://solscan.io/token/${encodeURIComponent(l.mint)}?cluster=devnet" target="_blank" rel="noopener noreferrer">Solscan <span class="arrow">↗</span></a>`;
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
  $('tk-mcap-label').textContent = l.migrated ? 'Market cap at graduation' : 'Market cap';
  $('tk-mcap').textContent = money(mcap);

  // Stat cards
  const raised = l.migrated ? 10 : raisedSol(l);
  const buys = l.trades.filter((t) => t.side === 'buy').length;
  $('stat-mcap').textContent = money(mcap);
  $('stat-mcap-sub').textContent = moneyAlt(mcap);
  $('trade-stat-volume').textContent = l.volumeSol !== undefined ? money(l.volumeSol) : '—';
  $('stat-volume-sub').textContent = l.volumeSol !== undefined ? moneyAlt(l.volumeSol) : '';
  $('trade-stat-swaps').textContent = l.tradeCount !== undefined ? String(l.tradeCount) : '—';
  $('stat-swaps-sub').textContent = l.trades.length ? `${buys} buys · ${l.trades.length - buys} sells${l.tradeCount && l.tradeCount > l.trades.length ? ` in last ${l.trades.length}` : ''}` : '';
  $('stat-raised').textContent = l.migrated ? 'Complete' : `${Math.round(l.progress * 100)}%`;
  $('stat-bar').style.width = `${Math.round((l.migrated ? 1 : l.progress) * 100)}%`;
  $('stat-fee').textContent = `${l.fee}% each way`;
  $('stat-fee-sub').textContent = `${l.creatorFeeShare}% to the creator`;

  // Bonding curve tab
  $('curve-chart').innerHTML = curveChart(l);
  $('chart-note').textContent = l.migrated ? '10 SOL in → migrated to Meteora DAMM v2, liquidity locked' : `${fmt(raised, 2)} of 10 SOL raised · ${fmt(10 - raised, 2)} SOL to graduation`;
  void renderChart(l);

  // Trades
  $('tab-trades-count').textContent = String(l.tradeCount ?? l.trades.length);
  $('trade-history-list').replaceChildren(...l.trades.slice(0, 30).map((t) => {
    const tr = document.createElement('tr');
    const tx = t.signature && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(t.signature)
      ? `<a href="https://solscan.io/tx/${encodeURIComponent(t.signature)}?cluster=devnet" target="_blank" rel="noopener noreferrer" class="mono">${short(t.signature)} ↗</a>`
      : '<span class="faint">Sample</span>';
    const p = t.tokens > 0 ? t.sol / t.tokens : 0;
    const buy = t.side === 'buy';
    tr.className = buy ? 'buy' : 'sell';
    tr.innerHTML = `<td><span class="side ${t.side}">${buy ? 'Buy' : 'Sell'}</span></td><td class="mono">${showUsd() ? usd(p * solUsd!) : tiny(p)}</td><td>${fmt(t.sol, 3)} <span class="faint">SOL</span></td><td class="${t.side}">${buy ? '+' : '−'}${amount(t.tokens)} <span class="faint">${escapeHtml(l.symbol)}</span></td><td>${solUsd ? usd(t.sol * solUsd) : '—'}</td><td>${tx}</td><td class="faint">${t.time ? ago(t.time).replace(' ago', '') : '—'}</td>`;
    return tr;
  }));
  $('trade-history-status').textContent = l.sample ? '' : !l.indexed ? 'Trades appear once the devnet index picks this pool up.' : indexedAt ? `From the devnet index, updated ${ago(Date.parse(indexedAt))}.` : '';
  if (!l.trades.length && l.indexed) $('trade-history-status').textContent = 'No trades yet. Be the first.';

  // Rules
  $('proof-mint').textContent = l.sample ? 'Sample' : l.mint;
  $('proof-creator').textContent = l.sample ? 'Sample' : l.creator;
  $('proof-config').textContent = l.sample ? 'Sample' : l.config;
  $('proof-fee').textContent = `${l.fee}% fixed · ${l.creatorFeeShare}% creator / ${100 - l.creatorFeeShare}% Noxmint after Meteora's cut`;
  $('proof-progress').textContent = l.migrated ? 'Reached · migrated to DAMM v2' : `${Math.round(l.progress * 100)}% of the 10 SOL threshold`;

  // Swap
  $('trade-graduated').hidden = !l.migrated || l.sample;
  $('trade-sample').hidden = !l.sample;
  $<HTMLAnchorElement>('graduated-explorer').href = `https://solscan.io/token/${encodeURIComponent(l.mint)}?cluster=devnet`;
  $('trade-status').textContent = l.sample || l.migrated ? '' : 'Trades are public on devnet. Check the minimum before you sign.';
  renderSwapEstimate();
  renderChecks(l);

  // Timeline
  const firstTrade = l.trades.length ? Math.min(...l.trades.filter((t) => t.time).map((t) => t.time!)) : undefined;
  const steps: Array<[boolean, string, string]> = [
    [true, 'Launched', l.createdAt ? ago(l.createdAt) : 'devnet'],
    [!!firstTrade || (l.tradeCount || 0) > 0, 'First trade', firstTrade ? ago(firstTrade) : '—'],
    [l.migrated, 'Graduated at 10 SOL', l.migrated ? 'done' : `${Math.round(l.progress * 100)}%`],
    [l.migrated, 'Liquidity locked in DAMM v2', l.migrated ? 'permanent' : 'after graduation'],
  ];
  $('timeline').innerHTML = steps.map(([done, label, meta]) => `<div class="${done ? 'done' : ''}"><i></i><span>${label}</span><small>${meta}</small></div>`).join('');
}

function renderPortfolio() {
  const mine = connectedWallet ? realLaunches().filter((l) => l.creator === connectedWallet) : [];
  $('my-grid').replaceChildren(...mine.map(card));
  $('my-empty').hidden = mine.length > 0;
  $('my-empty-text').textContent = connectedWallet ? 'This wallet hasn\'t launched a token on Noxmint yet.' : 'Connect a wallet to see the tokens you launched.';
}

function renderRows() {
  const steps: Array<[string, string, HTMLElement]> = [
    ['Launch', 'Pick a name, a picture and a 2–4% fee. One billion tokens are minted and the mint authority is revoked.', badge('curve', 'New moon', 0.04)],
    ['Trade on the curve', 'Anyone can buy and sell from the first second. The price rises as SOL comes in, and every trade is public.', badge('curve', 'Waxing', 0.5)],
    ['Graduate', 'At 10 SOL the pool moves to Meteora DAMM v2 and its liquidity is locked for good. The creator keeps 80% of fees.', badge('graduated', 'Full moon')],
    ['Hold unseen', 'Move tokens into a Privacy Rings balance. The amount is encrypted; only your viewing key can read it.', badge('planned', 'In development')],
  ];
  const rows = (target: string, list: typeof steps) => $(target).replaceChildren(...list.map(([title, text, b], i) => {
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<span class="idx">0${i + 1}</span><h3>${title}</h3><p>${text}</p>`;
    row.append(b); return row;
  }));
  rows('home-rows', steps);
  rows('how-rows', steps.map(([t, x, b]) => [t, x, b.cloneNode(true) as HTMLElement]));
  rows('status-rows', [
    ['Product and market', 'Launch flow, market, token pages and the devnet index are live.', badge('built', 'Built')],
    ['Meteora devnet integration', 'Launch, trades, fee claims and graduation verified on devnet. Browser-wallet tests remain.', badge('curve', 'Wallet tests left', 0.8)],
    ['Private holding', 'Reading a Privacy Rings balance works. Deposit, transfer and withdraw are next.', badge('curve', 'Balance read only', 0.3)],
    ['Mainnet', 'After end-to-end tests, dependency fixes and an independent security review.', badge('gated', 'Gated')],
  ]);
}

// ---------- Router ----------

const legacy: Record<string, string> = { '#home': '#/', '#discover': '#/discover', '#launch': '#/launch', '#wallet': '#/portfolio', '#protocol': '#/how', '#mechanism': '#/how', '#build-status': '#/how' };

function route() {
  if (legacy[location.hash]) { history.replaceState(null, '', legacy[location.hash]); }
  const [page = '', arg = ''] = location.hash.replace(/^#\/?/, '').split('/');
  const name = ['discover', 'token', 'launch', 'portfolio', 'how'].includes(page) ? page : 'home';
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
  if (!l || l.sample || l.migrated || !configs || !(Number($<HTMLInputElement>('trade-amount').value) > 0)) return;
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
  $<HTMLInputElement>('trade-amount').value = String(v.endsWith('M') ? parseFloat(v) * 1e6 : v.endsWith('K') ? parseFloat(v) * 1e3 : v);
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
  if (!l || l.sample || !configs || l.migrated) return;
  clearTradeQuote();
  const request = quoteRequest;
  quoteButton.disabled = true;
  tradeStatus.textContent = 'Reading the live pool…';
  try {
    const { quoteDevnetTrade, formatTokenAmount } = await import('./trade');
    const side = tradeSide();
    const amountIn = $<HTMLInputElement>('trade-amount').value.trim();
    const slippage = Number($<HTMLSelectElement>('trade-slippage').value);
    const quote = await quoteDevnetTrade(rpcUrl, l.pool, l.config, l.fee, l.creatorFeeShare, side, amountIn, slippage);
    if (request !== quoteRequest || selected?.pool !== quote.pool) return;
    acceptedQuote = quote;
    const unit = side === 'buy' ? l.symbol : 'SOL';
    const decimals = side === 'buy' ? 6 : 9;
    const out = Number(formatTokenAmount(quote.expectedAmountOutRaw, decimals));
    $('trade-output').textContent = amount(out);
    if (solUsd) $('trade-receive-usd').textContent = usd((side === 'buy' ? out * (curveMcap(raisedSol(l)) / SUPPLY) : out) * solUsd);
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
    tradeStatus.textContent = `Swap confirmed on devnet: ${signature}`;
    toast(`<span class="radar"></span><span>Swap confirmed on devnet</span>`);
    clearTradeQuote();
    if (configs) await loadMarket(configs);
  } catch (error) {
    clearTradeQuote();
    tradeStatus.textContent = error instanceof Error ? error.message : 'Devnet swap failed.';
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
      if (changed && currentPage.startsWith('token/') && selected) renderToken(selected.mint);
    }
  } catch { /* keep showing SOL */ }
}
void loadSolPrice();
setInterval(loadSolPrice, 60_000);
document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((t) => { const on = t === tab; t.classList.toggle('active', on); t.setAttribute('aria-selected', String(on)); });
  document.querySelectorAll<HTMLElement>('[data-tab-panel]').forEach((p) => { p.hidden = p.dataset.tabPanel !== tab.dataset.tab; });
}));

// ---------- Market data ----------

async function loadConfigs() {
  try {
    const response = await fetch('/devnet-configs.json', { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('No configs');
    const data = await response.json() as ConfigFile;
    if (data.network !== 'devnet' || data.creatorFeeShare !== 80 || !['2', '3', '4'].every((fee) => typeof data.configs?.[fee] === 'string')) throw new Error('Bad configs');
    configs = data;
    $<HTMLButtonElement>('deploy-button').disabled = false;
    $('deploy-status').textContent = 'Devnet configs verified. Connect a wallet when you are ready.';
    // Static snapshot paints the market at once; the live index and chain upgrade it.
    await Promise.all([loadIndex(true, '/devnet-index.json'), loadIndex(true), loadMarket(data)]);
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
    if (snapshot.network !== 'devnet' || !Array.isArray(snapshot.pools) || !Number.isFinite(Date.parse(snapshot.indexedAt))) return;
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

async function pollSlot() {
  if (document.hidden) return;
  try {
    const response = await fetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot', params: [{ commitment: 'confirmed' }] }), signal: AbortSignal.timeout(6000) });
    const result = await response.json() as { result?: number };
    if (typeof result.result === 'number') $('slot').textContent = result.result.toLocaleString('en-US');
  } catch { $('slot').textContent = 'offline'; }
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
  if (!provider?.connect || !provider.signTransaction) { status.textContent = 'You need a Solana wallet extension set to devnet.'; return; }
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
    status.textContent = 'Your wallet will show the launch transaction.';
    const result = await launchOnDevnet(signedWallet, { name, symbol, metadataUri, fee, configAddress: configs.configs[String(fee)] }, rpcUrl);
    status.textContent = `Launched on devnet. Mint ${result.mint}`;
    toast(`<span class="radar"></span><span><b>$${escapeHtml(symbol)}</b> is live on devnet</span>`, 8000);
    await loadMarket(configs);
    location.hash = `#/token/${encodeURIComponent(result.mint)}`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Devnet launch failed.';
  } finally { button.disabled = false; }
});

// ---------- Private balance ----------

$('privacy-read-button').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('privacy-read-button');
  const status = $('privacy-status');
  const w = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
  const provider = (w.phantom?.solana || w.solana) as { connect?: () => Promise<{ publicKey: import('@solana/web3.js').PublicKey }>; signMessage?: (message: Uint8Array, display?: string) => Promise<Uint8Array | { signature: Uint8Array }> } | undefined;
  if (!provider?.connect || !provider.signMessage) { status.textContent = 'You need a wallet that can sign messages.'; return; }
  button.disabled = true;
  try {
    const connected = await provider.connect();
    status.textContent = 'Approve the viewing-key message in your wallet…';
    const { readPrivateBalance } = await import('./privacy');
    const result = await readPrivateBalance({ publicKey: connected.publicKey, signMessage: provider.signMessage.bind(provider) }, rpcUrl);
    $('private-balance').innerHTML = result.registered ? `${(Number(result.lamports) / 1e9).toLocaleString('en-US', { maximumFractionDigits: 9 })}<span class="unit">SOL</span>` : 'Not registered';
    status.textContent = result.registered ? 'Decrypted in this browser only. Sign again to refresh.' : 'This wallet has no Privacy Rings registration on devnet yet.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Private balance could not be read.';
  } finally { button.disabled = false; }
});

// ---------- Boot ----------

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
document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => button.addEventListener('click', () => {
  marketFilter = button.dataset.filter as typeof marketFilter;
  document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((b) => { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
  renderDiscover();
}));
addEventListener('noxmint:wallet', () => { if (currentPage.startsWith('portfolio')) renderPortfolio(); });
addEventListener('hashchange', route);
initLaunchForm();
initWallet(rpcUrl);
renderRows();
route();
void loadConfigs();
void pollSlot();
setInterval(pollSlot, 20_000);
setInterval(() => { samples = sampleLaunches(); void loadIndex(); }, 60_000);
