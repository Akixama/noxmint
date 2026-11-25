/**
 * Replaces a native <select> with a styled button and option list. The native element stays in
 * the DOM (visually hidden) as the source of truth, so `.value` reads and `change`/`input`
 * listeners keep working.
 */
export function enhanceSelect(select: HTMLSelectElement) {
  if (select.dataset.enhanced) return;
  select.dataset.enhanced = 'true';
  const id = `${select.id || 'select'}-list`;

  const wrap = document.createElement('div');
  wrap.className = ['dd', ...['dd-full', 'dd-chip'].filter((c) => select.classList.contains(c))].join(' ');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dd-button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  const label = select.getAttribute('aria-label') || select.closest('label')?.firstChild?.textContent?.trim();
  if (label) button.setAttribute('aria-label', label);
  button.innerHTML = '<span class="dd-value"></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  const list = document.createElement('ul');
  list.className = 'dd-list';
  list.id = id;
  list.setAttribute('role', 'listbox');
  list.tabIndex = -1;
  list.hidden = true;

  select.before(wrap);
  wrap.append(button, list, select);
  select.classList.add('dd-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  let active = select.selectedIndex;
  const options = () => [...select.options];

  const paint = () => {
    button.querySelector('.dd-value')!.textContent = select.selectedOptions[0]?.textContent || '';
    list.replaceChildren(...options().map((option, i) => {
      const li = document.createElement('li');
      li.id = `${id}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === select.selectedIndex));
      li.classList.toggle('active', i === active);
      li.innerHTML = '<span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
      li.firstElementChild!.textContent = option.textContent;
      li.addEventListener('mousemove', () => { if (active !== i) { active = i; paint(); } });
      li.addEventListener('click', () => choose(i));
      return li;
    }));
    list.setAttribute('aria-activedescendant', `${id}-${active}`);
  };

  const open = () => {
    if (!list.hidden) return;
    active = select.selectedIndex;
    paint();
    list.hidden = false;
    wrap.classList.add('open');
    button.setAttribute('aria-expanded', 'true');
    // Open upward when there isn't room below.
    const room = window.innerHeight - button.getBoundingClientRect().bottom;
    wrap.classList.toggle('up', room < list.offsetHeight + 16);
    list.focus({ preventScroll: true });
  };
  const close = (refocus = true) => {
    if (list.hidden) return;
    list.hidden = true;
    wrap.classList.remove('open');
    button.setAttribute('aria-expanded', 'false');
    if (refocus) button.focus({ preventScroll: true });
  };
  const choose = (i: number) => {
    const changed = select.selectedIndex !== i;
    select.selectedIndex = i;
    paint();
    close();
    if (changed) {
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  button.addEventListener('click', () => (list.hidden ? open() : close()));
  button.addEventListener('keydown', (event) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); open(); }
  });
  list.addEventListener('keydown', (event) => {
    const count = select.options.length;
    if (event.key === 'ArrowDown') active = Math.min(count - 1, active + 1);
    else if (event.key === 'ArrowUp') active = Math.max(0, active - 1);
    else if (event.key === 'Home') active = 0;
    else if (event.key === 'End') active = count - 1;
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(active); return; }
    else if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    else if (event.key === 'Tab') { close(false); return; }
    else return;
    event.preventDefault();
    paint();
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  });
  document.addEventListener('pointerdown', (event) => { if (!wrap.contains(event.target as Node)) close(false); });
  select.addEventListener('change', paint);
  paint();
}
