import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts';
import { SUPPLY, curveMcap, type Trade } from './data';

export type ChartMode = 'mcap' | 'price';
export const TIMEFRAMES = [
  { label: '1m', sec: 60 },
  { label: '5m', sec: 300 },
  { label: '15m', sec: 900 },
  { label: '1h', sec: 3600 },
  { label: '4h', sec: 14_400 },
] as const;

const UP = '#f4f2e9';
const DOWN = '#d4574e';
const AXIS = 'rgba(240, 239, 234, .46)';
const GRID = 'rgba(240, 239, 234, .045)';
// Charts draw in UTC; shift by the viewer's offset so the axis reads in local time.
const tzShift = () => -new Date().getTimezoneOffset() * 60;

const subscripts = '₀₁₂₃₄₅₆₇₈₉';
/** 0.00000004444 → 0.0₇4444, the way trading screens show tiny token prices. */
export function formatPrice(p: number) {
  if (!isFinite(p) || p <= 0) return '0';
  if (p >= 0.01) return p.toFixed(4);
  // Leading zeros after the decimal point, then four significant digits.
  let zeros = Math.floor(-Math.log10(p));
  let sig = Math.round(p * 10 ** (zeros + 4));
  if (sig >= 10_000) { zeros -= 1; sig = Math.round(sig / 10); }
  const digits = String(sig).padStart(4, '0');
  if (zeros < 3) return `0.${'0'.repeat(zeros)}${digits}`;
  return `0.0${String(zeros).split('').map((d) => subscripts[+d]).join('')}${digits}`;
}
export const formatMcap = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}k` : v >= 100 ? v.toFixed(1) : v.toFixed(2));

type Candle = CandlestickData<UTCTimestamp> & { volume: number; trades: number };

/** Buckets trades (any order) into candles. Each candle opens where the last one closed. */
export function buildCandles(trades: Trade[], tf: number, mode: ChartMode): Candle[] {
  const points = trades
    .filter((t) => t.time && t.tokens > 0 && t.sol > 0)
    .map((t) => ({ time: t.time! / 1000, value: (t.sol / t.tokens) * (mode === 'mcap' ? SUPPLY : 1), sol: t.sol }))
    .sort((a, b) => a.time - b.time);
  const candles: Candle[] = [];
  for (const p of points) {
    const bucket = (Math.floor((p.time + tzShift()) / tf) * tf) as UTCTimestamp;
    const last = candles[candles.length - 1];
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, p.value);
      last.low = Math.min(last.low, p.value);
      last.close = p.value;
      last.volume += p.sol;
      last.trades++;
    } else {
      const open = last ? last.close : p.value;
      candles.push({ time: bucket, open, high: Math.max(open, p.value), low: Math.min(open, p.value), close: p.value, volume: p.sol, trades: 1 });
    }
  }
  return candles;
}

/** Picks the finest timeframe that keeps the history under ~160 candles. */
export function autoTimeframe(trades: Trade[]) {
  const times = trades.map((t) => t.time).filter((t): t is number => !!t);
  if (times.length < 2) return 300;
  const span = (Math.max(...times) - Math.min(...times)) / 1000;
  return (TIMEFRAMES.find((tf) => span / tf.sec <= 160) || TIMEFRAMES[TIMEFRAMES.length - 1]).sec;
}

export type PriceChart = {
  set(trades: Trade[], opts: { tf: number; mode: ChartMode; migrated: boolean; key: string }): Candle[];
};

export function mountPriceChart(host: HTMLElement, legend: HTMLElement): PriceChart {
  const font = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace';
  let mode: ChartMode = 'mcap';
  const fmt = (v: number) => (mode === 'mcap' ? formatMcap(v) : formatPrice(v));

  const chart: IChartApi = createChart(host, {
    autoSize: true,
    layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: AXIS, fontFamily: font, fontSize: 11, attributionLogo: false, panes: { separatorColor: 'rgba(240, 239, 234, .08)', separatorHoverColor: 'rgba(240, 239, 234, .16)', enableResize: false } },
    grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: 'rgba(240, 239, 234, .28)', style: LineStyle.Dashed, width: 1, labelBackgroundColor: '#202025' },
      horzLine: { color: 'rgba(240, 239, 234, .28)', style: LineStyle.Dashed, width: 1, labelBackgroundColor: '#202025' },
    },
    rightPriceScale: { borderColor: 'rgba(240, 239, 234, .08)', scaleMargins: { top: 0.14, bottom: 0.08 } },
    timeScale: { borderColor: 'rgba(240, 239, 234, .08)', timeVisible: true, secondsVisible: false, barSpacing: 10, minBarSpacing: 2, maxBarSpacing: 40, rightOffset: 6 },
    localization: { priceFormatter: fmt },
    handleScale: { axisPressedMouseMove: { time: true, price: true } },
  });

  const candles: ISeriesApi<'Candlestick'> = chart.addSeries(CandlestickSeries, {
    upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
    priceLineColor: 'rgba(244, 242, 233, .5)', priceLineStyle: LineStyle.Dashed,
    priceFormat: { type: 'custom', formatter: fmt, minMove: 1e-12 },
  });
  // Volume gets its own pane under the candles, like a trading terminal.
  const volume: ISeriesApi<'Histogram'> = chart.addSeries(HistogramSeries, { priceFormat: { type: 'custom', formatter: (v: number) => v.toFixed(2), minMove: 0.0001 }, lastValueVisible: false, priceLineVisible: false }, 1);
  chart.panes()[0].setStretchFactor(0.8);
  chart.panes()[1].setStretchFactor(0.2);
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.15, bottom: 0 } });

  let gradLine: IPriceLine | null = null;
  let data: Candle[] = [];
  let lastKey = '';
  const byTime = new Map<number, Candle>();

  const when = (t: number) => {
    const d = new Date((t - tzShift()) * 1000);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  const showLegend = (c?: Candle) => {
    if (!c) { legend.innerHTML = '<span>No trades in range</span>'; return; }
    const change = c.open ? ((c.close - c.open) / c.open) * 100 : 0;
    const cls = change >= 0 ? 'up' : 'down';
    legend.innerHTML = `<span>${when(c.time)}</span><span>O <b class="${cls}">${fmt(c.open)}</b></span><span>H <b class="${cls}">${fmt(c.high)}</b></span><span>L <b class="${cls}">${fmt(c.low)}</b></span><span>C <b class="${cls}">${fmt(c.close)}</b></span><span class="${cls}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</span><span>Vol <b>${c.volume.toFixed(3)}</b> SOL · ${c.trades} trade${c.trades === 1 ? '' : 's'}</span>`;
  };
  chart.subscribeCrosshairMove((param: MouseEventParams) => {
    const c = param.time !== undefined ? byTime.get(param.time as number) : undefined;
    showLegend(c || data[data.length - 1]);
  });

  return {
    set(trades, opts) {
      mode = opts.mode;
      data = buildCandles(trades, opts.tf, opts.mode);
      byTime.clear();
      data.forEach((c) => byTime.set(c.time, c));
      candles.setData(data.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
      volume.setData(data.map((c): HistogramData<UTCTimestamp> => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(244, 242, 233, .22)' : 'rgba(212, 87, 78, .32)' })));
      if (gradLine) { candles.removePriceLine(gradLine); gradLine = null; }
      if (!opts.migrated) {
        const target = mode === 'mcap' ? curveMcap(10) : curveMcap(10) / SUPPLY;
        gradLine = candles.createPriceLine({ price: target, color: 'rgba(240, 239, 234, .32)', lineStyle: LineStyle.SparseDotted, lineWidth: 1, axisLabelVisible: true, title: 'Graduation' });
      }
      // Reset the view only when the token, timeframe or mode changes, not on a data refresh.
      if (opts.key !== lastKey) {
        lastKey = opts.key;
        chart.timeScale().applyOptions({ barSpacing: data.length > 60 ? 8 : data.length > 20 ? 14 : 24 });
        chart.timeScale().scrollToRealTime();
        if (data.length <= 60) chart.timeScale().fitContent();
      }
      showLegend(data[data.length - 1]);
      return data;
    },
  };
}
