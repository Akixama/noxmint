// One drawn scene per inner page. The home page keeps the curve-to-moon hero
// (hero.ts); these are quieter and each shows what its page is for.
// All of them pause offscreen and render one still frame for reduced motion.

import { hashSeed, moonPath, rng } from './kit';

type Draw = (c: CanvasRenderingContext2D, w: number, h: number, now: number, dt: number) => void;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const MOON = '#f4f2e9';
const narrowAt = 700;

function run(canvas: HTMLCanvasElement, draw: Draw, onResize?: (w: number, h: number) => void) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let w = 0, h = 0, raf = 0, visible = false, last = 0;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = rect.width; h = rect.height;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    onResize?.(w, h);
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h, performance.now(), 0);
  };
  const frame = (now: number) => {
    raf = 0;
    if (!visible || document.hidden || reduced.matches || !w) return;
    const dt = last ? Math.min(64, now - last) : 16;
    last = now;
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h, now, dt);
    raf = requestAnimationFrame(frame);
  };
  const play = () => { if (!raf && visible && !document.hidden && !reduced.matches) { last = 0; raf = requestAnimationFrame(frame); } };
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver((e) => { visible = e[0]?.isIntersecting ?? false; play(); }).observe(canvas);
  document.addEventListener('visibilitychange', play);
  reduced.addEventListener('change', () => { resize(); play(); });
}

function moon(c: CanvasRenderingContext2D, x: number, y: number, r: number, phase: number, alpha = 1) {
  c.globalAlpha = alpha;
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = '#0c0c0f'; c.fill();
  c.strokeStyle = 'rgba(244,242,233,.32)'; c.lineWidth = 1; c.stroke();
  if (phase > 0.01) { c.fillStyle = MOON; c.fill(new Path2D(moonPath(x, y, Math.max(0.5, r - 0.6), phase))); }
  c.globalAlpha = 1;
}

function glow(c: CanvasRenderingContext2D, x: number, y: number, r: number, a: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(244,242,233,${a})`); g.addColorStop(1, 'rgba(244,242,233,0)');
  c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
}

const mono = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** Discover: a sky where every moon is a launch and its phase is curve progress. */
export function mountDiscoverScene(canvas: HTMLCanvasElement, phases: () => number[]) {
  type Body = { x: number; y: number; r: number; seed: number; drift: number };
  let bodies: Body[] = [];
  let stars: Array<[number, number, number, number]> = [];
  let count = 0;
  const place = (w: number, h: number) => {
    const list = phases();
    count = list.length;
    const random = rng(hashSeed('noxmint-sky'));
    const left = w < narrowAt ? 0.4 : 0.52;
    bodies = [];
    list.forEach((_, i) => {
      let x = 0, y = 0;
      for (let tries = 0; tries < 30; tries++) {
        x = w * (left + random() * (0.97 - left)); y = h * (0.12 + random() * 0.76);
        if (bodies.every((b) => Math.hypot(b.x - x, b.y - y) > 46)) break;
      }
      bodies.push({ x, y, r: 5 + random() * 9, seed: i * 1.7, drift: 0.4 + random() * 0.6 });
    });
    stars = Array.from({ length: 90 }, () => [random() * w, random() * h, random() * 1.1 + 0.2, random() * 6]);
  };
  run(canvas, (c, w, h, now) => {
    const list = phases();
    if (list.length !== count) place(w, h);
    const t = now / 1000;
    for (const [x, y, r, p] of stars) {
      c.fillStyle = `rgba(244,242,233,${0.08 + 0.12 * (0.5 + 0.5 * Math.sin(t * 0.8 + p))})`;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
    const pos = bodies.map((b) => ({ x: b.x + Math.sin(t * 0.15 * b.drift + b.seed) * 6, y: b.y + Math.cos(t * 0.12 * b.drift + b.seed) * 5, r: b.r }));
    // Constellation lines between near neighbours.
    c.lineWidth = 1;
    pos.forEach((a, i) => pos.forEach((b, j) => {
      if (j <= i) return;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 170) return;
      c.strokeStyle = `rgba(244,242,233,${0.08 * (1 - d / 170)})`;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }));
    pos.forEach((p, i) => {
      const phase = list[i] ?? 0;
      if (phase >= 1) glow(c, p.x, p.y, p.r * 4, 0.18);
      moon(c, p.x, p.y, p.r, phase, 0.9);
    });
  }, place);
}

/** Launch: a moon waxing from new to full inside a ring of mint ticks. */
export function mountLaunchScene(canvas: HTMLCanvasElement) {
  type Mote = { a: number; d: number; v: number };
  const motes: Mote[] = [];
  let flash = 0, lastCycle = 0;
  run(canvas, (c, w, h, now, dt) => {
    const narrow = w < narrowAt;
    const cx = w * (narrow ? 0.8 : 0.74), cy = h * 0.5;
    const R = Math.min(h * 0.26, narrow ? 54 : 92);
    const period = 7000;
    const cycle = Math.floor(now / period);
    const raw = (now % period) / period;
    const phase = reduced.matches ? 0.62 : Math.min(1, raw / 0.85);
    if (cycle !== lastCycle) { lastCycle = cycle; flash = 1; }
    flash = Math.max(0, flash - dt / 1200);
    // Ticks: the supply ring fills with the moon.
    const ticks = 72;
    for (let i = 0; i < ticks; i++) {
      const a = -Math.PI / 2 + (i / ticks) * Math.PI * 2;
      const lit = i / ticks <= phase;
      const r1 = R + 18, r2 = R + (i % 6 === 0 ? 30 : 24);
      c.strokeStyle = lit ? 'rgba(244,242,233,.55)' : 'rgba(244,242,233,.1)';
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); c.stroke();
    }
    // Motes drift in and are absorbed: liquidity arriving.
    if (!reduced.matches && motes.length < 40 && Math.random() < 0.25) motes.push({ a: Math.random() * Math.PI * 2, d: R * (2.2 + Math.random() * 1.6), v: 18 + Math.random() * 30 });
    for (let i = motes.length - 1; i >= 0; i--) {
      const m = motes[i];
      m.d -= m.v * dt / 1000; m.a += 0.12 * dt / 1000;
      if (m.d < R) { motes.splice(i, 1); continue; }
      c.fillStyle = `rgba(244,242,233,${Math.min(0.6, (R * 3.6 - m.d) / (R * 3)) })`;
      c.beginPath(); c.arc(cx + Math.cos(m.a) * m.d, cy + Math.sin(m.a) * m.d, 1.2, 0, Math.PI * 2); c.fill();
    }
    glow(c, cx, cy, R * 2.6, 0.06 + phase * 0.12 + flash * 0.2);
    moon(c, cx, cy, R, phase);
    if (flash > 0) {
      c.strokeStyle = `rgba(244,242,233,${flash * 0.5})`;
      c.beginPath(); c.arc(cx, cy, R + 34 + (1 - flash) * 60, 0, Math.PI * 2); c.stroke();
    }
    if (!narrow) {
      c.font = mono; c.fillStyle = 'rgba(164,163,158,.75)'; c.textAlign = 'center';
      c.fillText(`${Math.round(phase * 1000).toLocaleString('en-US')},000,000 minted`, cx, cy + R + 56);
      c.textAlign = 'start';
    }
  });
}

/** Portfolio: encrypted characters; a lens (your viewing key) holds them still. */
export function mountPortfolioScene(canvas: HTMLCanvasElement) {
  const glyphs = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const cell = 16;
  let cols = 0, rows = 0, chars: string[] = [];
  let pointer: { x: number; y: number } | null = null;
  const lens = { x: 0, y: 0 };
  const host = canvas.parentElement!;
  host.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); pointer = { x: e.clientX - r.left, y: e.clientY - r.top }; }, { passive: true });
  host.addEventListener('pointerleave', () => { pointer = null; });
  run(canvas, (c, w, h, now) => {
    const narrow = w < narrowAt;
    const t = now / 1000;
    const target = pointer && pointer.x > w * 0.35 ? pointer : { x: w * (narrow ? 0.72 : 0.7) + Math.cos(t * 0.35) * w * 0.1, y: h * 0.5 + Math.sin(t * 0.5) * h * 0.18 };
    lens.x += (target.x - lens.x) * 0.06; lens.y += (target.y - lens.y) * 0.06;
    const L = narrow ? 70 : 110;
    c.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const start = Math.floor(cols * (narrow ? 0.3 : 0.4));
    for (let y = 0; y < rows; y++) for (let x = start; x < cols; x++) {
      const i = y * cols + x;
      const px = x * cell + cell / 2, py = y * cell + cell / 2;
      const d = Math.hypot(px - lens.x, py - lens.y);
      const inside = d < L;
      if (!inside && !reduced.matches && Math.random() < 0.02) chars[i] = glyphs[Math.floor(Math.random() * glyphs.length)];
      const fadeIn = Math.min(1, (x - start) / 8);
      const a = inside ? 0.25 + 0.6 * (1 - d / L) : 0.07;
      c.fillStyle = `rgba(244,242,233,${a * fadeIn})`;
      c.fillText(chars[i], px, py);
    }
    c.strokeStyle = 'rgba(244,242,233,.22)'; c.lineWidth = 1;
    c.beginPath(); c.arc(lens.x, lens.y, L, 0, Math.PI * 2); c.stroke();
    glow(c, lens.x, lens.y, L, 0.05);
    if (!narrow) { c.font = mono; c.fillStyle = 'rgba(164,163,158,.8)'; c.textAlign = 'start'; c.fillText('viewing key', lens.x + L * 0.72, lens.y - L * 0.72); }
    c.textBaseline = 'alphabetic';
  }, (w, h) => {
    cols = Math.ceil(w / cell); rows = Math.ceil(h / cell);
    chars = Array.from({ length: cols * rows }, () => glyphs[Math.floor(Math.random() * glyphs.length)]);
    lens.x = w * 0.7; lens.y = h * 0.5;
  });
}

/** How it works: the four stages as four moons, with a pulse walking between them. */
export function mountHowScene(canvas: HTMLCanvasElement) {
  const labels = ['launch', 'trade', 'graduate', 'hold unseen'];
  const phases = [0.04, 0.5, 1, 1];
  const dots = Array.from({ length: 120 }, (_, i) => { const r = rng(i + 7); return [r() * 2 - 1, r() * 2 - 1, r() * 4] as const; });
  run(canvas, (c, w, h, now) => {
    const narrow = w < narrowAt;
    const x0 = w * (narrow ? 0.46 : 0.56), x1 = w * 0.92, y = h * 0.5;
    const R = narrow ? 13 : 20;
    const xs = labels.map((_, i) => x0 + ((x1 - x0) * i) / 3);
    const period = 6400;
    const t = reduced.matches ? 0.55 : (now % period) / period;
    const head = t * 3.4;
    c.strokeStyle = 'rgba(244,242,233,.14)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(xs[0], y); c.lineTo(xs[3], y); c.stroke();
    const hx = xs[0] + Math.min(3, head) * (xs[1] - xs[0]);
    const g = c.createLinearGradient(hx - 120, 0, hx, 0);
    g.addColorStop(0, 'rgba(244,242,233,0)'); g.addColorStop(1, 'rgba(244,242,233,.8)');
    c.strokeStyle = g; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(Math.max(xs[0], hx - 120), y); c.lineTo(hx, y); c.stroke();
    xs.forEach((x, i) => {
      const near = Math.max(0, 1 - Math.abs(head - i) * 1.6);
      glow(c, x, y, R * 3.2, 0.05 + near * 0.22);
      if (i < 3) moon(c, x, y, R, phases[i]);
      else {
        // The veiled moon: a full disc you can only see as scattered points.
        for (const [dx, dy, p] of dots) {
          if (dx * dx + dy * dy > 1) continue;
          const a = 0.15 + 0.45 * (0.5 + 0.5 * Math.sin(now / 600 + p));
          c.fillStyle = `rgba(244,242,233,${a})`;
          c.fillRect(x + dx * R - 0.8, y + dy * R - 0.8, 1.6, 1.6);
        }
        c.strokeStyle = 'rgba(244,242,233,.2)'; c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.stroke();
      }
      if (!narrow) { c.font = mono; c.textAlign = 'center'; c.fillStyle = `rgba(164,163,158,${0.6 + near * 0.4})`; c.fillText(`0${i + 1} ${labels[i]}`, x, y + R + 24); }
    });
    c.textAlign = 'start';
  });
}
