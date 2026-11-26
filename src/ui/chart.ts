import {
  AreaSeries,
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
import { SUPPLY, graduationMcap, type CurveId, type Trade } from './data';
import { tiny, usd } from './kit';

export type ChartMode = 'mcap' | 'price';
export type ChartStyle = 'candles' | 'line';
export type ChartOpts = { tf: number; mode: ChartMode; style: ChartStyle; solUsd: number | null; migrated: boolean; curve: CurveId; key: string };

export const TIMEFRAMES = [
  { label: '1s', sec: 1 },
  { label: '1m', sec: 60 },
  { label: '5m', sec: 300 },
  { label: '15m', sec: 900 },
  { label: '1h', sec: 3600 },
  { label: '4h', sec: 14_400 },
] as const;

const UP = '#5ad19a';
const DOWN = '#d4574e';
const AXIS = 'rgba(240, 239, 234, .46)';
const GRID = 'rgba(240, 239, 234, .04)';
// Charts draw in UTC; shift by the viewer's offset so the axis reads in local time.
const tzShift = () => -new Date().getTimezoneOffset() * 60;

/** Axis and legend text for a value in the current mode and currency. */
export function formatValue(v: number, mode: ChartMode, solUsd: number | null) {
  if (solUsd) return usd(v);
  if (mode === 'price') return tiny(v);
  return v >= 1000 ? `${(v / 1000).toFixed(2)}K` : v >= 100 ? v.toFixed(1) : v.toFixed(2);
}

type Candle = CandlestickData<UTCTimestamp> & { volume: number; trades: number };

/** Buckets trades (any order) into candles. Each candle opens where the last one closed. */
export function buildCandles(trades: Trade[], tf: number, mode: ChartMode, rate = 1): Candle[] {
  const points = trades
    .filter((t) => t.time && t.tokens > 0 && t.sol > 0)
    .map((t) => ({ time: t.time! / 1000, value: (t.sol / t.tokens) * (mode === 'mcap' ? SUPPLY : 1) * rate, sol: t.sol }))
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

export type PriceChart = { set(trades: Trade[], opts: ChartOpts): Candle[] };

export function mountPriceChart(host: HTMLElement, legend: HTMLElement): PriceChart {
  const font = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace';
  let opts: ChartOpts = { tf: 300, mode: 'mcap', style: 'candles', solUsd: null, migrated: false, curve: 'pump', key: '' };
  const fmt = (v: number) => formatValue(v, opts.mode, opts.solUsd);

  const chart: IChartApi = createChart(host, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' }, textColor: AXIS, fontFamily: font, fontSize: 11, attributionLogo: false,
      panes: { separatorColor: 'rgba(240, 239, 234, .06)', separatorHoverColor: 'rgba(240, 239, 234, .14)', enableResize: false },
    },
    grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: 'rgba(240, 239, 234, .28)', style: LineStyle.Dashed, width: 1, labelBackgroundColor: '#202025' },
      horzLine: { color: 'rgba(240, 239, 234, .28)', style: LineStyle.Dashed, width: 1, labelBackgroundColor: '#202025' },
    },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.08 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, barSpacing: 10, minBarSpacing: 2, maxBarSpacing: 40, rightOffset: 6 },
    localization: { priceFormatter: fmt },
    handleScale: { axisPressedMouseMove: { time: true, price: true } },
  });

  const priceFormat = { type: 'custom' as const, formatter: fmt, minMove: 1e-12 };
  const candles: ISeriesApi<'Candlestick'> = chart.addSeries(CandlestickSeries, {
    upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
    priceLineColor: 'rgba(244, 242, 233, .5)', priceLineStyle: LineStyle.Dashed, priceFormat,
  });
  const line: ISeriesApi<'Area'> = chart.addSeries(AreaSeries, {
    lineColor: '#f4f2e9', lineWidth: 2, topColor: 'rgba(244, 242, 233, .18)', bottomColor: 'rgba(244, 242, 233, 0)',
    priceLineColor: 'rgba(244, 242, 233, .5)', priceLineStyle: LineStyle.Dashed, priceFormat, visible: false,
    crosshairMarkerBackgroundColor: '#f4f2e9', crosshairMarkerBorderColor: '#08080a',
  });
  // Volume gets its own pane under the price, like a trading terminal.
  const volume: ISeriesApi<'Histogram'> = chart.addSeries(HistogramSeries, { priceFormat: { type: 'custom', formatter: (v: number) => v.toFixed(2), minMove: 0.0001 }, lastValueVisible: false, priceLineVisible: false }, 1);
  chart.panes()[0].setStretchFactor(0.82);
  chart.panes()[1].setStretchFactor(0.18);
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.15, bottom: 0 } });

  let gradLine: { series: ISeriesApi<'Candlestick'> | ISeriesApi<'Area'>; line: IPriceLine } | null = null;
  let data: Candle[] = [];
  let lastKey = '';
  const byTime = new Map<number, Candle>();

  const when = (t: number) => new Date((t - tzShift()) * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const showLegend = (c?: Candle) => {
    if (!c) { legend.innerHTML = ''; return; }
    const change = c.open ? ((c.close - c.open) / c.open) * 100 : 0;
    const cls = change >= 0 ? 'up' : 'down';
    const sol = opts.solUsd ? usd(c.volume * opts.solUsd) : `${c.volume.toFixed(3)} SOL`;
    legend.innerHTML = `<span>${when(c.time)}</span><span>O <b class="${cls}">${fmt(c.open)}</b></span><span>H <b class="${cls}">${fmt(c.high)}</b></span><span>L <b class="${cls}">${fmt(c.low)}</b></span><span>C <b class="${cls}">${fmt(c.close)}</b></span><span class="${cls}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</span><span>Vol <b>${sol}</b> · ${c.trades} trade${c.trades === 1 ? '' : 's'}</span>`;
  };
  chart.subscribeCrosshairMove((param: MouseEventParams) => {
    const c = param.time !== undefined ? byTime.get(param.time as number) : undefined;
    showLegend(c || data[data.length - 1]);
  });

  return {
    set(trades, next) {
      opts = next;
      const rate = next.solUsd || 1;
      data = buildCandles(trades, next.tf, next.mode, rate);
      byTime.clear();
      data.forEach((c) => byTime.set(c.time, c));
      candles.applyOptions({ visible: next.style === 'candles' });
      line.applyOptions({ visible: next.style === 'line' });
      candles.setData(data.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
      line.setData(data.map(({ time, close }) => ({ time, value: close })));
      volume.setData(data.map((c): HistogramData<UTCTimestamp> => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(90, 209, 154, .3)' : 'rgba(212, 87, 78, .32)' })));
      if (gradLine) { gradLine.series.removePriceLine(gradLine.line); gradLine = null; }
      if (!next.migrated) {
        const target = (next.mode === 'mcap' ? graduationMcap(next.curve) : graduationMcap(next.curve) / SUPPLY) * rate;
        const series = next.style === 'candles' ? candles : line;
        gradLine = { series, line: series.createPriceLine({ price: target, color: 'rgba(240, 239, 234, .32)', lineStyle: LineStyle.SparseDotted, lineWidth: 1, axisLabelVisible: true, title: 'Graduation' }) };
      }
      // Reset the view only when the token or timeframe changes, not on a data refresh or style switch.
      chart.timeScale().applyOptions({ secondsVisible: next.tf < 60 });
      const viewKey = `${next.key}:${next.tf}`;
      if (viewKey !== lastKey) {
        lastKey = viewKey;
        chart.timeScale().applyOptions({ barSpacing: data.length > 60 ? 8 : data.length > 20 ? 14 : 24 });
        chart.timeScale().scrollToRealTime();
        if (data.length <= 60) chart.timeScale().fitContent();
      }
      showLegend(data[data.length - 1]);
      return data;
    },
  };
}
