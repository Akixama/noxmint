// Noxmint's signal field is a product-specific public-to-private visual.
// The pointer spotlight adapts React Bits' Spotlight Card interaction:
// https://github.com/DavidHDev/react-bits/tree/main/src/content/Components/SpotlightCard
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

if (!reducedMotion.matches) {
  const revealTargets = [...document.querySelectorAll(
    '.page-section:not(.hero) .section-heading, .page-section:not(.hero) .market-window, .page-section:not(.hero) .mechanism-grid, .page-section:not(.hero) .launch-layout, .page-section:not(.hero) .wallet-panel, .page-section:not(.hero) .visibility-table, .page-section:not(.hero) .milestones'
  )];
  if ('IntersectionObserver' in window) {
    document.documentElement.classList.add('motion-ready');
    const reveals = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    for (const element of revealTargets) reveals.observe(element);
  }
}

if (finePointer.matches && !reducedMotion.matches) {
  for (const card of document.querySelectorAll('.hero-proof, .market-window, .receipt')) {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
      card.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
    }, { passive: true });
  }
}

const canvas = document.getElementById('signal-canvas');
const context = canvas?.getContext('2d', { alpha: true });
if (canvas && context) {
  let width = 0;
  let height = 0;
  let frame = 0;
  let visible = true;
  let pointerX = -999;
  let pointerY = -999;
  let lastDraw = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    render(performance.now());
  }

  function render(time) {
    if (!width || !height) return;
    context.clearRect(0, 0, width, height);
    const phase = reducedMotion.matches ? 0 : time * 0.00034;
    for (let line = 0; line < 18; line++) {
      const baseline = height * (.14 + line * .043);
      context.beginPath();
      for (let x = 0; x <= width + 5; x += 5) {
        const influence = Math.max(0, 1 - Math.abs(x - pointerX) / 145);
        const wave = Math.sin(x * .017 + phase * 8 + line * .32) * (5 + line * .35);
        const ripple = Math.sin((x - pointerX) * .026 + phase * 7) * influence * 13;
        const y = baseline + wave + ripple;
        if (x === 0) context.moveTo(x, y); else context.lineTo(x, y);
      }
      context.strokeStyle = `rgba(${line % 4 === 0 ? '225,225,225' : '132,132,132'},${line % 4 === 0 ? .24 : .13})`;
      context.lineWidth = line % 4 === 0 ? 1.2 : .7;
      context.stroke();
    }
    const signalX = width * (.14 + (Math.sin(phase * 2) + 1) * .36);
    const signalY = height * .72 + Math.sin(phase * 8) * 8;
    const halo = context.createRadialGradient(signalX, signalY, 0, signalX, signalY, 40);
    halo.addColorStop(0, 'rgba(238,238,238,.38)');
    halo.addColorStop(1, 'rgba(238,238,238,0)');
    context.fillStyle = halo;
    context.fillRect(signalX - 40, signalY - 40, 80, 80);
    context.fillStyle = '#f2f2f0';
    context.fillRect(signalX - 2, signalY - 2, 4, 4);
  }

  function tick(time) {
    if (!visible || document.hidden || reducedMotion.matches) { frame = 0; return; }
    if (time - lastDraw >= 32) { render(time); lastDraw = time; }
    frame = requestAnimationFrame(tick);
  }

  function updatePlayback() {
    if (visible && !document.hidden && !reducedMotion.matches && !frame) frame = requestAnimationFrame(tick);
    if ((!visible || document.hidden || reducedMotion.matches) && frame) { cancelAnimationFrame(frame); frame = 0; }
  }

  new ResizeObserver(resize).observe(canvas);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? false;
      updatePlayback();
    }).observe(canvas);
  }
  document.addEventListener('visibilitychange', updatePlayback);
  reducedMotion.addEventListener('change', () => { render(performance.now()); updatePlayback(); });
  if (finePointer.matches && !reducedMotion.matches) {
    canvas.parentElement.addEventListener('pointermove', (event) => {
      const rect = canvas.getBoundingClientRect();
      pointerX = event.clientX - rect.left;
      pointerY = event.clientY - rect.top;
    }, { passive: true });
    canvas.parentElement.addEventListener('pointerleave', () => { pointerX = -999; pointerY = -999; });
  }
  updatePlayback();
}
