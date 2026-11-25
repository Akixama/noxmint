import { hashSeed, rng } from './kit';

export type Trade = { side: 'buy' | 'sell'; tokens: number; sol: number; time?: number; signature?: string; sample: boolean };

export type Launch = {
  mint: string;
  name: string;
  symbol: string;
  pool: string;
  creator: string;
  config: string;
  fee: 2 | 3 | 4;
  creatorFeeShare: 30 | 80;
  progress: number;
  migrated: boolean;
  sample: boolean;
  createdAt?: number;
  volumeSol?: number;
  tradeCount?: number;
  description: string;
  image?: string;
  trades: Trade[];
  indexed: boolean;
};

/** Sample launches fill the devnet market. Set VITE_SAMPLE_DATA=off for mainnet. */
export const sampleDataOn = (import.meta.env.VITE_SAMPLE_DATA ?? 'on') !== 'off';

const seeds: Array<[string, string, string, number]> = [
  ['Lantern Moth', 'MOTH', 'A token for people who build at night and ship by morning.', 0.94],
  ['Quiet Harbor', 'HARBOR', 'A slow coin for a calm community. No roadmap, just the dock.', 0.71],
  ['Night Ferry', 'FERRY', 'The last crossing of the day, tokenized. Holders ride free.', 0.47],
  ['Owl Court', 'OWLC', 'A members club for night-owl traders. Meetings start at 3am.', 1],
  ['Velvet Hour', 'VELVET', 'Named after the hour after midnight when everything is quiet.', 0.28],
  ['Tidewatch', 'TIDE', 'Tracks the tide. Charts the moon. Does nothing else.', 0.62],
  ['Ember Lane', 'EMBER', 'A street-food collective raising for its first night market.', 0.13],
  ['Low Orbit Club', 'ORBIT', 'For anyone who has stared at satellites from a rooftop.', 0.36],
  ['Paper Crane', 'CRANE', 'One thousand cranes, one wish, one billion tokens.', 0.08],
  ['Moss Signal', 'MOSS', 'A field-recording label paying artists from trading fees.', 0.55],
  ['Deep Shift', 'SHIFT', 'For the people who keep things running while you sleep.', 0.19],
  ['Static Choir', 'CHOIR', 'A radio show broadcast between stations.', 0.03],
  ['Late Tram', 'TRAM', 'The 1:40 tram, the only one still running.', 0.84],
  ['Fogline', 'FOG', 'Just launched. Nothing to see yet.', 0],
];

const base58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function fakeAddress(random: () => number) {
  let out = '';
  for (let i = 0; i < 44; i++) out += base58[Math.floor(random() * base58.length)];
  return out;
}

export function sampleLaunches(now = Date.now()): Launch[] {
  if (!sampleDataOn) return [];
  // Anchor to the current hour so ages read naturally but stay stable between refreshes.
  const anchor = Math.floor(now / 3_600_000) * 3_600_000;
  return seeds.map(([name, symbol, description, progress], index) => {
    const random = rng(hashSeed(`noxmint-sample-${symbol}`));
    const ageHours = index === seeds.length - 1 ? 0.3 : 0.6 + Math.pow(random(), 1.6) * 70;
    const createdAt = anchor - ageHours * 3_600_000;
    const raised = progress * 10;
    const n = progress === 0 ? 0 : Math.min(260, Math.max(4, Math.round(raised * (8 + random() * 16))));
    const trades = sampleTrades(random, n, raised, createdAt, progress >= 1 ? createdAt + (anchor - createdAt) * (0.35 + random() * 0.4) : anchor - random() * 600_000);
    const tradeCount = trades.length;
    const volumeSol = trades.reduce((sum, t) => sum + t.sol, 0);
    return {
      mint: fakeAddress(random), pool: fakeAddress(random), creator: fakeAddress(random), config: 'sample',
      name, symbol, description, fee: ([2, 3, 4] as const)[Math.floor(random() * 3)], creatorFeeShare: 80 as const,
      progress, migrated: progress >= 1, sample: true, createdAt, volumeSol, tradeCount, trades, indexed: true,
    };
  });
}

/**
 * The Noxmint curve (scripts/curve-preset.mjs) behaves like a constant-product pool with 5 SOL of
 * virtual liquidity: 750M of the 1B supply sell for 10 SOL, so the market cap runs from about
 * 4.4 SOL at launch to 40 SOL at graduation. Used for spot price and for sample trade history.
 */
export const SUPPLY = 1_000_000_000;
const VIRTUAL_SOL = 5;
const CURVE_K = 5_625_000_000;
export const curvePrice = (solIn: number) => (VIRTUAL_SOL + solIn) ** 2 / CURVE_K;
export const curveMcap = (solIn: number) => curvePrice(solIn) * SUPPLY;
const tokensBetween = (a: number, b: number) => Math.abs(CURVE_K / (VIRTUAL_SOL + a) - CURVE_K / (VIRTUAL_SOL + b));

/** Estimated tokens out for a SOL buy at the current raise, after the trading fee. A live quote replaces it. */
export function curveBuy(solIn: number, raised: number, feePct: number) {
  const net = Math.min(solIn * (1 - feePct / 100), Math.max(0, 10 - raised));
  const tokens = tokensBetween(raised, raised + net);
  return { tokens, impact: net > 0 ? (curvePrice(raised + net) / curvePrice(raised) - 1) * 100 : 0 };
}

/** Estimated SOL out for a token sell at the current raise, after the trading fee. */
export function curveSell(tokensIn: number, raised: number, feePct: number) {
  const after = Math.max(0, CURVE_K / (CURVE_K / (VIRTUAL_SOL + raised) + tokensIn) - VIRTUAL_SOL);
  const sol = (raised - after) * (1 - feePct / 100);
  return { sol, impact: raised > 0 ? (1 - curvePrice(after) / curvePrice(raised)) * 100 : 0 };
}

/** A seeded trade path that walks the curve from 0 to raised SOL, newest first. */
function sampleTrades(random: () => number, n: number, raised: number, start: number, end: number): Trade[] {
  if (!n) return [];
  // Bursty timing: short gaps in clusters, long quiet stretches between them.
  const gaps = Array.from({ length: n }, () => -Math.log(1 - random() * 0.999) * (random() < 0.3 ? 4 : 0.6));
  const total = gaps.reduce((a, b) => a + b, 0);
  let acc = 0;
  const times = gaps.map((g) => start + ((acc += g) / total) * (end - start));
  // Drift up the curve with momentum swings, never below 0 or past graduation early.
  const shape = 0.7 + random() * 0.8;
  let wiggle = 0;
  let prev = 0;
  const trades: Trade[] = [];
  for (let i = 0; i < n; i++) {
    const f = (i + 1) / n;
    wiggle = wiggle * 0.82 + (random() - 0.5) * 0.34;
    const jitter = (random() - 0.5) * 0.08;
    let target = i === n - 1 ? raised : raised * (Math.pow(f, shape) + (wiggle + jitter) * (1 - f * 0.8));
    target = Math.max(0, Math.min(i === n - 1 ? 10 : 9.9, target));
    if (Math.abs(target - prev) < 0.004) target = Math.min(9.9, prev + 0.004 + random() * 0.02);
    const sol = Math.abs(target - prev);
    trades.push({ side: target >= prev ? 'buy' : 'sell', sol, tokens: tokensBetween(prev, target), time: Math.round(times[i]), sample: true });
    prev = target;
  }
  return trades.reverse();
}

/** Stage helpers shared by cards, filters and the detail page. */
export const isNew = (launch: Launch, now = Date.now()) => !!launch.createdAt && now - launch.createdAt < 6 * 3_600_000 && !launch.migrated;
export const raisedSol = (launch: Launch) => Math.min(10, launch.progress * 10);
