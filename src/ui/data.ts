import { hashSeed, rng } from './kit';

export type Trade = { side: 'buy' | 'sell'; tokens: number; sol: number; time?: number; signature?: string; trader?: string; sample: boolean };

export type Launch = {
  mint: string;
  name: string;
  symbol: string;
  pool: string;
  creator: string;
  config: string;
  fee: 2 | 3 | 4;
  creatorFeeShare: 30 | 80;
  curve: CurveId;
  progress: number;
  migrated: boolean;
  sample: boolean;
  createdAt?: number;
  volumeSol?: number;
  tradeCount?: number;
  description: string;
  image?: string;
  links?: { website?: string; twitter?: string; telegram?: string };
  trades: Trade[];
  indexed: boolean;
};

/** Sample launches fill the devnet market. Set VITE_SAMPLE_DATA=off for mainnet. */
export const sampleDataOn = import.meta.env.VITE_NETWORK !== 'mainnet' && (import.meta.env.VITE_SAMPLE_DATA ?? 'on') !== 'off';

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
export function fakeAddress(random: () => number) {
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
    const raised = progress * graduationSol('pump');
    const n = progress === 0 ? 0 : Math.min(260, Math.max(4, Math.round(raised * (8 + random() * 16))));
    const trades = sampleTrades(random, n, raised, createdAt, progress >= 1 ? createdAt + (anchor - createdAt) * (0.35 + random() * 0.4) : anchor - random() * 600_000);
    const tradeCount = trades.length;
    const volumeSol = trades.reduce((sum, t) => sum + t.sol, 0);
    return {
      mint: fakeAddress(random), pool: fakeAddress(random), creator: fakeAddress(random), config: 'sample',
      name, symbol, description, fee: ([2, 3, 4] as const)[Math.floor(random() * 3)], creatorFeeShare: 80 as const,
      curve: 'pump' as const, progress, migrated: progress >= 1, sample: true, createdAt, volumeSol, tradeCount, trades, indexed: true,
    };
  });
}

/**
 * Noxmint curves (scripts/curve-preset.mjs) are single constant-product segments. 'pump' sells
 * 800M of the 1B supply for 85 SOL, so market cap runs from about 26.6 SOL to 425 SOL, the sizes
 * pump.fun-style launchpads use. 'small' is the earlier 10 SOL devnet curve (4.4 to 40 SOL).
 * From the graduation threshold Q and the supply share p left for DAMM v2, the virtual SOL is
 * V = Qp / (1 - 2p) and the invariant is K = (V + Q)² · pS / Q.
 */
export type CurveId = 'pump' | 'small';
export const SUPPLY = 1_000_000_000;
const SHAPES: Record<CurveId, { threshold: number; migrationShare: number }> = {
  pump: { threshold: 85, migrationShare: 0.2 },
  small: { threshold: 10, migrationShare: 0.25 },
};
function shape(curve: CurveId) {
  const { threshold: Q, migrationShare: p } = SHAPES[curve];
  const V = (Q * p) / (1 - 2 * p);
  return { Q, V, K: ((V + Q) ** 2 * p * SUPPLY) / Q };
}
/** SOL that has to go in before the pool graduates. */
export const graduationSol = (curve: CurveId = 'pump') => SHAPES[curve].threshold;
/** Tokens reserved for the DAMM v2 pool at graduation, so not for sale on the curve. */
export const migrationTokens = (curve: CurveId = 'pump') => SHAPES[curve].migrationShare * SUPPLY;
/** Tokens sold so far on the curve after `raised` SOL went in. */
export const tokensSold = (raised: number, curve: CurveId = 'pump') => tokensBetween(0, raised, curve);
export const curvePrice = (solIn: number, curve: CurveId = 'pump') => { const { V, K } = shape(curve); return (V + solIn) ** 2 / K; };
export const curveMcap = (solIn: number, curve: CurveId = 'pump') => curvePrice(solIn, curve) * SUPPLY;
export const graduationMcap = (curve: CurveId = 'pump') => curveMcap(graduationSol(curve), curve);
const tokensBetween = (a: number, b: number, curve: CurveId) => { const { V, K } = shape(curve); return Math.abs(K / (V + a) - K / (V + b)); };

/** Estimated tokens out for a SOL buy at the current raise, after the trading fee. A live quote replaces it. */
export function curveBuy(solIn: number, raised: number, feePct: number, curve: CurveId = 'pump') {
  const net = Math.min(solIn * (1 - feePct / 100), Math.max(0, graduationSol(curve) - raised));
  const tokens = tokensBetween(raised, raised + net, curve);
  return { tokens, impact: net > 0 ? (curvePrice(raised + net, curve) / curvePrice(raised, curve) - 1) * 100 : 0 };
}

/** Estimated SOL out for a token sell at the current raise, after the trading fee. */
export function curveSell(tokensIn: number, raised: number, feePct: number, curve: CurveId = 'pump') {
  const { V, K } = shape(curve);
  const after = Math.max(0, K / (K / (V + raised) + tokensIn) - V);
  const sol = (raised - after) * (1 - feePct / 100);
  return { sol, impact: raised > 0 ? (1 - curvePrice(after, curve) / curvePrice(raised, curve)) * 100 : 0 };
}

/** A seeded trade path that walks the curve from 0 to raised SOL, newest first. */
function sampleTrades(random: () => number, n: number, raised: number, start: number, end: number): Trade[] {
  if (!n) return [];
  const Q = graduationSol('pump');
  // A handful of repeat traders, like a real book.
  const wallets = Array.from({ length: 6 + Math.floor(random() * 26) }, () => fakeAddress(random));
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
    target = Math.max(0, Math.min(i === n - 1 ? Q : Q * 0.99, target));
    if (Math.abs(target - prev) < Q * 0.0004) {
      // Nudge away from a flat step; at the cap, a small sell instead of a zero-size buy.
      const step = Q * (0.0004 + random() * 0.002);
      target = prev + step <= Q * 0.99 ? prev + step : prev - step;
    }
    const sol = Math.abs(target - prev);
    trades.push({ side: target >= prev ? 'buy' : 'sell', sol, tokens: tokensBetween(prev, target, 'pump'), time: Math.round(times[i]), trader: wallets[Math.floor(Math.pow(random(), 1.6) * wallets.length)], sample: true });
    prev = target;
  }
  return trades.reverse();
}

/** Stage helpers shared by cards, filters and the detail page. */
export const isNew = (launch: Launch, now = Date.now()) => !!launch.createdAt && now - launch.createdAt < 6 * 3_600_000 && !launch.migrated;
export const raisedSol = (launch: Launch) => (launch.migrated ? graduationSol(launch.curve) : Math.min(graduationSol(launch.curve), launch.progress * graduationSol(launch.curve)));
