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
    const tradeCount = progress === 0 ? 0 : Math.max(3, Math.round(raised * (6 + random() * 14)));
    const volumeSol = progress === 0 ? 0 : raised * (1.2 + random() * 1.4);
    const trades: Trade[] = [];
    let t = anchor - random() * 900_000;
    for (let i = 0; i < Math.min(tradeCount, 12); i++) {
      const side = random() < 0.68 ? 'buy' : 'sell';
      const sol = Math.pow(random(), 2.2) * 2.4 + 0.01;
      trades.push({ side, sol, tokens: sol * (2_400_000 / (1 + raised)) * (0.8 + random() * 0.4), time: Math.max(createdAt, t), sample: true });
      t -= 120_000 + random() * Math.max(600_000, ageHours * 3_600_000 / 10);
    }
    return {
      mint: fakeAddress(random), pool: fakeAddress(random), creator: fakeAddress(random), config: 'sample',
      name, symbol, description, fee: ([2, 3, 4] as const)[Math.floor(random() * 3)], creatorFeeShare: 80 as const,
      progress, migrated: progress >= 1, sample: true, createdAt, volumeSol, tradeCount, trades, indexed: true,
    };
  });
}

/** Stage helpers shared by cards, filters and the detail page. */
export const isNew = (launch: Launch, now = Date.now()) => !!launch.createdAt && now - launch.createdAt < 6 * 3_600_000 && !launch.migrated;
export const raisedSol = (launch: Launch) => Math.min(10, launch.progress * 10);
