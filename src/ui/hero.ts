// Noxmint's hero object: public buys (strands) converge into one bonding curve,
// fill a moon that goes from new to full at graduation, then dissolve into an
// encrypted veil. Drawn in code; pauses when hidden; static for reduced motion.

type Point = { x: number; y: number };
type Pulse = { strand: number; t: number; speed: number; size: number };
type Spark = { x: number; y: number; vx: number; vy: number; life: number };

const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export function mountHero(canvas: HTMLCanvasElement, quiet: boolean) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let w = 0, h = 0, raf = 0, visible = false, last = 0, nextPulse = 0;
  let moonPhase = 0.35, flash = 0;
  let strands: Point[][] = [];
  let curve: Point[] = [];
  let G: Point = { x: 0, y: 0 };
  let cells: Float32Array = new Float32Array(0);
  let cols = 0, rows = 0;
  const cell = 6;
  let veilTop = 0, veilLeft = 0;
  const pulses: Pulse[] = [];
  const sparks: Spark[] = [];
  const strandCount = quiet ? 14 : 22;

  function bezier(a: Point, c: Point, b: Point, n: number) {
    const pts: Point[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y });
    }
    return pts;
  }

  function layout() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = rect.width; h = rect.height;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    const narrow = w < 700;
    // Home: graduation sits right of the centred text block so nothing overlaps it.
    G = quiet ? { x: w * (narrow ? 0.84 : 0.62), y: h * (narrow ? 0.72 : 0.42) } : { x: w * (narrow ? 0.8 : 0.82), y: h * (narrow ? 0.9 : 0.6) };
    const start: Point = quiet ? { x: w * 0.12, y: h * 1.02 } : { x: -w * 0.02, y: h * 1.0 };
    // Main bonding curve: price accelerates as SOL comes in (convex).
    curve = bezier(start, { x: G.x * 0.78, y: start.y }, G, 80);
    strands = [];
    for (let i = 0; i < strandCount; i++) {
      const f = i / (strandCount - 1);
      const from: Point = { x: start.x + (G.x - start.x) * (0.05 + f * 0.55), y: h + 4 };
      if (quiet && f > 0.7) { from.x = w * 0.02; from.y = h * (0.15 + (f - 0.7) * 2); }
      const mid = curve[Math.min(curve.length - 1, Math.floor((0.3 + f * 0.55) * curve.length))];
      strands.push(bezier(from, { x: (from.x + mid.x) / 2, y: from.y - (from.y - mid.y) * 0.2 }, G, 48));
    }
    veilLeft = G.x + 18;
    const band = quiet ? 88 : 72;
    veilTop = G.y - band / 2;
    cols = Math.max(0, Math.ceil((w - veilLeft) / cell));
    rows = Math.ceil(band / cell);
    cells = new Float32Array(cols * rows);
    for (let i = 0; i < cells.length; i++) if (Math.random() < 0.08) cells[i] = Math.random() * 0.6;
    draw(performance.now(), 0);
  }

  function spawn() {
    pulses.push({ strand: Math.floor(Math.random() * strands.length), t: 0, speed: 0.22 + Math.random() * 0.28, size: 1 + Math.random() * 1.6 });
  }

  function path(points: Point[]) {
    ctx!.beginPath();
    points.forEach((p, i) => (i ? ctx!.lineTo(p.x, p.y) : ctx!.moveTo(p.x, p.y)));
  }

  function at(points: Point[], t: number) {
    const f = Math.min(points.length - 1, Math.max(0, t * (points.length - 1)));
    const i = Math.floor(f), r = f - i, a = points[i], b = points[Math.min(points.length - 1, i + 1)];
    return { x: a.x + (b.x - a.x) * r, y: a.y + (b.y - a.y) * r };
  }

  function draw(now: number, dt: number) {
    if (!w || !h) return;
    const c = ctx!;
    c.clearRect(0, 0, w, h);

    // Strands: individual public buys.
    c.lineWidth = 1;
    strands.forEach((s, i) => {
      path(s);
      c.strokeStyle = `rgba(240,239,234,${0.035 + (i % 4 === 0 ? 0.035 : 0)})`;
      c.stroke();
    });

    // The curve itself.
    path(curve);
    const grad = c.createLinearGradient(curve[0].x, 0, G.x, 0);
    grad.addColorStop(0, 'rgba(244,242,233,0)');
    grad.addColorStop(0.5, 'rgba(244,242,233,.22)');
    grad.addColorStop(1, 'rgba(244,242,233,.75)');
    c.strokeStyle = grad; c.lineWidth = 1.4; c.stroke();

    // Pulses travelling up strands.
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += (dt / 1000) * p.speed * (0.6 + p.t * 1.4);
      if (p.t >= 1) {
        pulses.splice(i, 1);
        moonPhase += 0.045 * p.size;
        for (let k = 0; k < 2 + Math.round(p.size); k++) sparks.push({ x: G.x + 10, y: G.y + (Math.random() - 0.5) * 8, vx: 30 + Math.random() * 70, vy: (Math.random() - 0.5) * 18, life: 1 });
        continue;
      }
      const s = strands[p.strand];
      for (let k = 0; k < 10; k++) {
        const tt = p.t - k * 0.012;
        if (tt < 0) break;
        const q = at(s, tt);
        c.fillStyle = `rgba(244,242,233,${(1 - k / 10) * 0.9})`;
        const r = p.size * (1 - k / 14);
        c.beginPath(); c.arc(q.x, q.y, r, 0, Math.PI * 2); c.fill();
      }
    }

    if (moonPhase >= 1) { moonPhase = 0.02; flash = 1; }
    flash = Math.max(0, flash - dt / 1400);

    // The veil: encrypted holdings. Sparks light quantised cells, which decay.
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx * dt / 1000; s.y += s.vy * dt / 1000; s.vy *= 0.98;
      s.life -= dt / 5200;
      const cx = Math.floor((s.x - veilLeft) / cell), cy = Math.floor((s.y - veilTop) / cell);
      if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) cells[cy * cols + cx] = Math.min(1, cells[cy * cols + cx] + 0.9 * s.life);
      if (s.life <= 0 || s.x > w) sparks.splice(i, 1);
    }
    const decay = Math.pow(0.4, dt / 1000);
    for (let y = 0; y < rows; y++) {
      const edge = 1 - Math.abs((y + 0.5) / rows - 0.5) * 2;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        cells[i] *= decay;
        const fade = Math.max(0, 1 - x / cols);
        const alpha = 0.03 * edge * fade + cells[i] * 0.7 * fade;
        if (alpha < 0.01) continue;
        c.fillStyle = `rgba(244,242,233,${alpha})`;
        c.fillRect(veilLeft + x * cell, veilTop + y * cell, 2, 2);
      }
    }

    // The moon at graduation.
    const R = quiet ? 13 : 15;
    const glow = c.createRadialGradient(G.x, G.y, 0, G.x, G.y, R * 6);
    glow.addColorStop(0, `rgba(244,242,233,${0.14 + moonPhase * 0.14 + flash * 0.3})`);
    glow.addColorStop(1, 'rgba(244,242,233,0)');
    c.fillStyle = glow; c.fillRect(G.x - R * 6, G.y - R * 6, R * 12, R * 12);
    c.beginPath(); c.arc(G.x, G.y, R, 0, Math.PI * 2); c.fillStyle = '#0b0b0d'; c.fill();
    c.strokeStyle = 'rgba(244,242,233,.35)'; c.lineWidth = 1; c.stroke();
    const lit = new Path2D(moonSvg(G.x, G.y, R - 0.5, Math.min(1, moonPhase)));
    c.fillStyle = '#f4f2e9'; c.fill(lit);
    if (flash > 0) {
      c.beginPath(); c.arc(G.x, G.y, R + (1 - flash) * 46, 0, Math.PI * 2);
      c.strokeStyle = `rgba(244,242,233,${flash * 0.6})`; c.lineWidth = 1; c.stroke();
    }
    if (!quiet && w >= 700) {
      c.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      c.fillStyle = 'rgba(164,163,158,.7)';
      c.fillText('graduation · 10 SOL', G.x - 56, G.y + R + 22);
      c.fillText('held unseen', Math.min(w - 90, G.x + 120), G.y - 46);
    }
  }

  function moonSvg(cx: number, cy: number, r: number, p: number) {
    if (p >= 0.999) return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
    const rx = r * Math.abs(1 - 2 * p);
    return `M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}A${rx} ${r} 0 0 ${p < 0.5 ? 0 : 1} ${cx} ${cy - r}Z`;
  }

  function frame(now: number) {
    raf = 0;
    if (!visible || document.hidden || reduced.matches) return;
    const dt = last ? Math.min(64, now - last) : 16;
    last = now;
    if (now > nextPulse) { spawn(); nextPulse = now + 260 + Math.random() * (quiet ? 1200 : 700); }
    draw(now, dt);
    raf = requestAnimationFrame(frame);
  }

  function play() {
    if (!raf && visible && !document.hidden && !reduced.matches) { last = 0; raf = requestAnimationFrame(frame); }
  }

  new ResizeObserver(layout).observe(canvas);
  new IntersectionObserver((entries) => { visible = entries[0]?.isIntersecting ?? false; play(); }).observe(canvas);
  document.addEventListener('visibilitychange', play);
  reduced.addEventListener('change', () => { draw(performance.now(), 0); play(); });
  // Seed a little activity so the first frame is not empty.
  for (let i = 0; i < 6; i++) { spawn(); pulses[pulses.length - 1].t = Math.random() * 0.8; }
}
