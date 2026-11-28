/** A holder bubble map: size is share of supply, links join wallets that share a first funder. */
export type BubbleKind = 'curve' | 'amm' | 'private' | 'creator' | 'you' | 'holder';
export type BubbleNode = { id: string; pct: number; kind: BubbleKind; cluster?: number; href?: string; title: string };
export type BubbleLink = [number, number];

/** Cluster colours: the site accent first, then warm and cool companions (no purple). */
export const CLUSTER_COLORS = ['#5ad19a', '#f5b544', '#7cc4ff', '#ef8a6b', '#e6d27a', '#8fd3c7'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Deterministic packing: golden-angle seed, then collision, centring and link springs. */
export function layoutBubbles(nodes: BubbleNode[], links: BubbleLink[], W: number, H: number) {
  const total = nodes.reduce((s, n) => s + Math.max(n.pct, 0.05), 0) || 1;
  const scale = Math.sqrt((0.3 * W * H) / (Math.PI * total));
  const pts = nodes.map((n, i) => {
    const r = Math.max(7, Math.min(H * 0.27, Math.sqrt(Math.max(n.pct, 0.05)) * scale));
    const a = i * 2.39996, d = 18 * Math.sqrt(i);
    return { x: W / 2 + Math.cos(a) * d, y: H / 2 + Math.sin(a) * d, r };
  });
  for (let step = 0; step < 420; step++) {
    const k = 1 - step / 420;
    for (const p of pts) { p.x += (W / 2 - p.x) * 0.012 * k; p.y += (H / 2 - p.y) * 0.018 * k; }
    for (const [a, b] of links) {
      const p = pts[a], q = pts[b];
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1;
      const want = p.r + q.r + 10, f = ((d - want) / d) * 0.04;
      p.x += dx * f; p.y += dy * f; q.x -= dx * f; q.y -= dy * f;
    }
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const p = pts[i], q = pts[j];
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 0.01, min = p.r + q.r + 4;
      if (d < min) {
        const push = (min - d) / 2, ux = dx / d, uy = dy / d;
        p.x -= ux * push; p.y -= uy * push; q.x += ux * push; q.y += uy * push;
      }
    }
    for (const p of pts) { p.x = Math.min(W - p.r - 2, Math.max(p.r + 2, p.x)); p.y = Math.min(H - p.r - 2, Math.max(p.r + 2, p.y)); }
  }
  return pts;
}

export function bubbleSvg(nodes: BubbleNode[], links: BubbleLink[], W = 800, H = 440) {
  const pts = layoutBubbles(nodes, links, W, H);
  const color = (n: BubbleNode) => (n.cluster !== undefined ? CLUSTER_COLORS[n.cluster % CLUSTER_COLORS.length] : null);
  const lines = links.map(([a, b]) => {
    const c = color(nodes[a]) || '#a4a39e';
    return `<line x1="${pts[a].x.toFixed(1)}" y1="${pts[a].y.toFixed(1)}" x2="${pts[b].x.toFixed(1)}" y2="${pts[b].y.toFixed(1)}" stroke="${c}" stroke-opacity=".55" stroke-width="1.5"/>`;
  }).join('');
  const names: Partial<Record<BubbleKind, string>> = { curve: 'Bonding curve', amm: 'Pool', private: 'Privacy Rings', creator: 'Creator', you: 'You' };
  const circles = nodes.map((n, i) => {
    const p = pts[i], c = color(n);
    let fill = 'rgba(240,239,234,.07)', stroke = 'rgba(240,239,234,.28)', dash = '', width = 1;
    if (c) { fill = `${c}33`; stroke = c; }
    if (n.kind === 'curve' || n.kind === 'amm') { fill = 'rgba(240,239,234,.04)'; stroke = 'rgba(240,239,234,.35)'; dash = ' stroke-dasharray="4 4"'; }
    if (n.kind === 'private') { fill = 'url(#bm-veil)'; stroke = '#f4f2e9'; }
    if (n.kind === 'creator' || n.kind === 'you') { stroke = '#5ad19a'; width = 2; }
    const name = names[n.kind];
    const text = p.r >= 26 ? `<text x="${p.x.toFixed(1)}" y="${(p.y + (name ? -3 : 4)).toFixed(1)}" text-anchor="middle" class="bm-pct">${n.pct < 0.01 ? '<0.01' : n.pct.toFixed(n.pct < 10 ? 2 : 1)}%</text>${name ? `<text x="${p.x.toFixed(1)}" y="${(p.y + 12).toFixed(1)}" text-anchor="middle" class="bm-name">${name}</text>` : ''}` : '';
    const circle = `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${dash}><title>${esc(n.title)}</title></circle>${text}`;
    return n.href ? `<a href="${esc(n.href)}" target="_blank" rel="noopener noreferrer">${circle}</a>` : `<g>${circle}</g>`;
  }).join('');
  return `<svg class="bm" viewBox="0 0 ${W} ${H}" role="img" aria-label="Holder bubble map">
    <defs><pattern id="bm-veil" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(244,242,233,.06)"/><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(244,242,233,.35)" stroke-width="1.2"/></pattern></defs>
    ${lines}${circles}</svg>`;
}

/** Group wallets that share a first funder, or that funded each other. Returns cluster ids and links. */
export function clusterByFunder(owners: string[], funders: Map<string, string | null>) {
  const parent = owners.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => { parent[find(a)] = find(b); };
  const links: BubbleLink[] = [];
  const byFunder = new Map<string, number[]>();
  owners.forEach((o, i) => {
    const f = funders.get(o);
    if (!f) return;
    const j = owners.indexOf(f);
    if (j >= 0) { union(i, j); links.push([i, j]); }
    byFunder.set(f, [...(byFunder.get(f) || []), i]);
  });
  for (const group of byFunder.values()) for (let k = 1; k < group.length; k++) { union(group[0], group[k]); links.push([group[0], group[k]]); }
  const roots = new Map<number, number[]>();
  owners.forEach((_, i) => roots.set(find(i), [...(roots.get(find(i)) || []), i]));
  const cluster = new Array<number | undefined>(owners.length).fill(undefined);
  let next = 0;
  for (const members of roots.values()) if (members.length > 1) { members.forEach((m) => (cluster[m] = next)); next++; }
  return { cluster, links, clusters: next };
}
