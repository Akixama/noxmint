// Small UI kit: seeded randomness, token art, moon-phase badges and formatting.

export function hashSeed(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lit part of a moon at phase p (0 new, 1 full), as an SVG path. */
export function moonPath(cx: number, cy: number, r: number, p: number) {
  const phase = Math.min(1, Math.max(0, p));
  if (phase >= 0.999) return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
  const rx = r * Math.abs(1 - 2 * phase);
  const sweep = phase < 0.5 ? 0 : 1;
  return `M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}A${rx} ${r} 0 0 ${sweep} ${cx} ${cy - r}Z`;
}

export function moonIcon(p: number, size = 12) {
  const r = size / 2 - 1;
  const c = size / 2;
  return `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="1"/><path d="${moonPath(c, c, r, p)}" fill="currentColor"/></svg>`;
}

const hues = [8, 22, 34, 44, 196, 208, 222, 338, 352, 186];

/** Deterministic token art from a seed. No text, so it is safe to inline. */
export function tokenArt(seed: string) {
  const random = rng(hashSeed(seed));
  const hue = hues[Math.floor(random() * hues.length)];
  const motif = Math.floor(random() * 4);
  const id = `a${hashSeed(seed).toString(36)}`;
  const sat = 30 + Math.round(random() * 28);
  const glowX = 30 + Math.round(random() * 40);
  const glowY = 25 + Math.round(random() * 40);
  const ink = `hsl(${hue} ${sat}% 74%)`;
  const deep = `hsl(${hue} ${sat}% 16%)`;
  let shape = '';
  if (motif === 0) {
    const p = 0.18 + random() * 0.5;
    shape = `<circle cx="100" cy="62" r="34" fill="${deep}" stroke="${ink}" stroke-opacity=".3"/><path d="${moonPath(100, 62, 34, p)}" fill="${ink}" opacity=".92"/>`;
  } else if (motif === 1) {
    for (let i = 0; i < 7; i++) shape += `<circle cx="${70 + random() * 60}" cy="${50 + random() * 30}" r="${10 + i * 9}" fill="none" stroke="${ink}" stroke-opacity="${0.75 - i * 0.09}" stroke-width="${1.6 - i * 0.12}"/>`;
  } else if (motif === 2) {
    shape = `<circle cx="100" cy="86" r="40" fill="${ink}" opacity=".9"/>`;
    for (let i = 0; i < 6; i++) shape += `<rect x="0" y="${88 + i * 7}" width="200" height="${2 + i * 0.6}" fill="#08080a"/>`;
    shape += `<rect x="0" y="126" width="200" height="12" fill="#08080a"/>`;
  } else {
    shape = `<ellipse cx="100" cy="62" rx="70" ry="20" fill="none" stroke="${ink}" stroke-opacity=".5" transform="rotate(${-20 + random() * 40} 100 62)"/><ellipse cx="100" cy="62" rx="46" ry="13" fill="none" stroke="${ink}" stroke-opacity=".35" transform="rotate(${-30 + random() * 60} 100 62)"/><circle cx="100" cy="62" r="16" fill="${ink}"/><circle cx="${40 + random() * 120}" cy="${30 + random() * 60}" r="3" fill="${ink}"/>`;
  }
  let stars = '';
  for (let i = 0; i < 14; i++) stars += `<circle cx="${(random() * 200).toFixed(1)}" cy="${(random() * 125).toFixed(1)}" r="${(0.4 + random() * 0.8).toFixed(2)}" fill="#fff" opacity="${(0.15 + random() * 0.45).toFixed(2)}"/>`;
  return `<svg class="art" viewBox="0 0 200 125" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><radialGradient id="${id}" cx="${glowX}%" cy="${glowY}%" r="75%"><stop offset="0" stop-color="hsl(${hue} ${sat}% 24%)"/><stop offset="1" stop-color="#0a0a0c"/></radialGradient></defs><rect width="200" height="125" fill="url(#${id})"/>${stars}${shape}</svg>`;
}

export function artSquare(seed: string, image?: string) {
  if (image) return `<img class="art" src="${encodeURI(image)}" alt="" style="object-fit: cover; background: #111" />`;
  return tokenArt(seed).replace('viewBox="0 0 200 125"', 'viewBox="37 0 125 125"');
}

export type BadgeKind = 'live' | 'curve' | 'graduated' | 'new' | 'sample' | 'loading' | 'planned' | 'gated' | 'built';

export function badge(kind: BadgeKind, label: string, progress = 0) {
  const el = document.createElement('span');
  el.className = `badge${kind === 'sample' ? ' sample' : kind === 'planned' || kind === 'gated' ? ' quiet' : ''}`;
  let icon = '';
  if (kind === 'live' || kind === 'new') icon = '<span class="radar" aria-hidden="true"></span>';
  else if (kind === 'curve') icon = moonIcon(progress);
  else if (kind === 'graduated' || kind === 'built') icon = `<svg viewBox="0 0 12 12" aria-hidden="true" class="check-draw"><circle cx="6" cy="6" r="5.5" fill="currentColor" opacity=".9"/><path d="M3.4 6.2 5.2 8l3.4-3.8" fill="none" stroke="#08080a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  else if (kind === 'loading') icon = '<span class="spin" aria-hidden="true"></span>';
  else if (kind === 'sample') icon = '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-dasharray="2 2"/></svg>';
  else if (kind === 'planned') icon = '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor"/></svg>';
  else if (kind === 'gated') icon = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.5" y="5.5" width="7" height="5" rx="1" fill="none" stroke="currentColor"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor"/></svg>';
  el.innerHTML = icon;
  el.append(label);
  return el;
}

export function ago(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function fmt(value: number, maxDigits?: number) {
  const abs = Math.abs(value);
  const digits = maxDigits ?? (abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 1 ? 2 : abs >= 0.01 ? 3 : 4);
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function compact(value: number) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: value >= 1e6 ? 1 : 0 }).format(value);
}

const subscripts = '₀₁₂₃₄₅₆₇₈₉';
/** 0.00000004444 → 0.0₇4444, the way trading screens show tiny token prices. */
export function tiny(p: number) {
  if (!isFinite(p) || p <= 0) return '0';
  if (p >= 1) return p.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (p >= 0.01) return p.toFixed(4);
  let zeros = Math.floor(-Math.log10(p));
  let sig = Math.round(p * 10 ** (zeros + 4));
  if (sig >= 10_000) { zeros -= 1; sig = Math.round(sig / 10); }
  const digits = String(sig).padStart(4, '0');
  if (zeros < 3) return `0.${'0'.repeat(zeros)}${digits}`;
  return `0.0${String(zeros).split('').map((d) => subscripts[+d]).join('')}${digits}`;
}

/** Dollar amounts the way trading screens show them: $131.7K, $12.34, $0.0₅1234. */
export function usd(v: number) {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `$${(v / 1e3).toFixed(1)}K`;
  if (abs >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
  if (abs >= 0.01) return `$${v.toFixed(2)}`;
  return `$${tiny(v)}`;
}

/** Compact token or SOL amounts: 31.87K, 2.05M, 0.068. */
export function amount(v: number) {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  if (abs >= 1) return v.toFixed(2);
  if (abs >= 0.001) return v.toFixed(3);
  return tiny(v);
}

export function short(address: string) {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

/** Count-up for figures. Ported from React Bits' CountUp (MIT + Commons Clause). */
export function countUp(el: HTMLElement, to: number, format: (n: number) => string, duration = 1400) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const from = Number(el.dataset.value || 0);
  el.dataset.value = String(to);
  if (reduce || from === to) { el.textContent = format(to); return; }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    el.textContent = format(from + (to - from) * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function toast(html: string, timeout = 5200) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = html;
  host.append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, timeout);
}

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The hue a token's generated art uses, so its card can carry the same colour. */
export function tokenHue(seed: string) {
  const random = rng(hashSeed(seed));
  return hues[Math.floor(random() * hues.length)];
}

/** Small bonding curve with the token's position on it. */
export function miniCurve(progress: number, migrated: boolean) {
  const W = 280, H = 64, L = 6, R = 10, T = 10, B = 8;
  const k = 0.25, p = (s: number) => Math.pow(1 + k * s, 2), p0 = p(0), p10 = p(10);
  const X = (s: number) => L + (s / 10) * (W - L - R);
  const Y = (s: number) => T + (1 - (p(s) - p0) / (p10 - p0)) * (H - T - B);
  const raised = migrated ? 10 : Math.min(10, Math.max(0, progress * 10));
  const pts = (to: number) => Array.from({ length: 41 }, (_, i) => (i / 40) * to).map((s) => `${X(s).toFixed(1)},${Y(s).toFixed(1)}`).join(' ');
  const mx = X(raised), my = Y(raised), id = `mc${Math.round(progress * 1000)}${migrated ? 'g' : ''}`;
  return `<svg class="lc-curve" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f2e9" stop-opacity=".22"/><stop offset="1" stop-color="#f4f2e9" stop-opacity="0"/></linearGradient></defs>
    <line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="rgba(240,239,234,.1)"/>
    <line x1="${X(10)}" y1="${T - 4}" x2="${X(10)}" y2="${H - B}" stroke="rgba(240,239,234,.18)" stroke-dasharray="2 3"/>
    <polyline points="${pts(10)}" fill="none" stroke="rgba(240,239,234,.2)" stroke-dasharray="2 4"/>
    ${raised > 0 ? `<polygon points="${X(0)},${H - B} ${pts(raised)} ${mx},${H - B}" fill="url(#${id})"/><polyline points="${pts(raised)}" fill="none" stroke="#f4f2e9" stroke-width="1.6" stroke-linecap="round"/>` : ''}
    <circle class="lc-dot-halo" cx="${mx}" cy="${my}" r="9" fill="rgba(244,242,233,.12)"/>
    <circle cx="${mx}" cy="${my}" r="4" fill="#f4f2e9"/>
  </svg>`;
}

/** Larger moon for the card corner: lit fraction is curve progress. */
export function moonDisc(p: number, size = 36) {
  const c = size / 2, r = c - 1.5;
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${r}" fill="#0c0c0f" stroke="rgba(240,239,234,.28)"/><path d="${moonPath(c, c, r - 0.5, p)}" fill="#f4f2e9"/></svg>`;
}
