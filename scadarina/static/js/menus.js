// Menu bar: titles in a row, each opening a list of entries.
//
// initMenuBar(barEl, menus) builds it and returns { refresh(), close() }.
//   menu:  { id, label, items }
//   item:  { type: 'item' | 'check' | 'radio' | 'separator',
//            id, label, shortcut, action(), checked(), enabled() }
// `checked` and `enabled` are asked every time a menu opens, and again on refresh().
//
// Menus open on click, so they work by touch. Once one is open, pointing at
// another title switches to it. Escape, a click elsewhere or choosing an entry
// closes the menu. Arrow keys move inside and between menus.

const ROLES = { item: 'menuitem', check: 'menuitemcheckbox', radio: 'menuitemradio' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function initMenuBar(barEl, menus) {
  let open = null; // the entry of the menu that is open
  barEl.setAttribute('role', 'menubar');

  const entries = menus.map((menu) => {
    const wrap = el('div', 'menu');
    const title = el('button', 'menu-title', menu.label);
    title.type = 'button';
    title.dataset.menu = menu.id;
    title.setAttribute('aria-haspopup', 'menu');
    title.setAttribute('aria-expanded', 'false');

    const popup = el('div', 'menu-popup');
    popup.setAttribute('role', 'menu');
    popup.hidden = true;

    const buttons = [];
    menu.items.forEach((item) => {
      if (item.type === 'separator') {
        const line = el('div', 'menu-separator');
        line.setAttribute('role', 'separator');
        popup.appendChild(line);
        return;
      }
      const button = el('button', 'menu-item');
      button.type = 'button';
      button.dataset.item = item.id;
      button.setAttribute('role', ROLES[item.type] || ROLES.item);
      button.append(el('span', 'menu-check'), el('span', 'menu-label', item.label));
      if (item.shortcut) button.append(el('span', 'menu-shortcut', item.shortcut));
      button.addEventListener('click', () => {
        close();
        if (item.action) item.action();
      });
      popup.appendChild(button);
      buttons.push({ item, button });
    });

    wrap.append(title, popup);
    barEl.appendChild(wrap);
    return { menu, wrap, title, popup, buttons };
  });

  function refreshEntry(entry) {
    entry.buttons.forEach(({ item, button }) => {
      button.disabled = item.enabled ? !item.enabled() : false;
      if (item.type === 'check' || item.type === 'radio') {
        button.setAttribute('aria-checked', item.checked && item.checked() ? 'true' : 'false');
      }
    });
  }

  function close() {
    if (!open) return;
    open.popup.hidden = true;
    open.title.setAttribute('aria-expanded', 'false');
    open.wrap.classList.remove('open');
    open = null;
  }

  function show(entry) {
    if (open === entry) return;
    close();
    refreshEntry(entry);
    entry.popup.hidden = false;
    entry.title.setAttribute('aria-expanded', 'true');
    entry.wrap.classList.add('open');
    open = entry;
  }

  const enabledButtons = (entry) => entry.buttons.map(({ button }) => button).filter((b) => !b.disabled);

  // Moves the focus to the next or previous entry that can be chosen.
  function moveFocus(entry, step) {
    const list = enabledButtons(entry);
    if (!list.length) return;
    const index = list.indexOf(document.activeElement);
    const next = index === -1 ? (step > 0 ? 0 : list.length - 1) : (index + step + list.length) % list.length;
    list[next].focus();
  }

  entries.forEach((entry, index) => {
    entry.title.addEventListener('click', () => {
      if (open === entry) close();
      else show(entry);
    });
    entry.title.addEventListener('pointerenter', (e) => {
      // Only a mouse "points"; a touch opens by its click.
      if (open && open !== entry && e.pointerType === 'mouse') show(entry);
    });

    entry.wrap.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        show(entry);
        moveFocus(entry, e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.key === 'ArrowRight' ? 1 : -1;
        const neighbour = entries[(index + step + entries.length) % entries.length];
        const wasOpen = !!open;
        neighbour.title.focus();
        if (wasOpen) show(neighbour);
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open) return;
    e.preventDefault();
    const { title } = open;
    close();
    title.focus();
  });

  document.addEventListener('pointerdown', (e) => {
    if (open && !barEl.contains(e.target)) close();
  });
  window.addEventListener('blur', close);

  return {
    // Re-reads `checked` and `enabled` for the menu that is open, if any.
    refresh() {
      if (open) refreshEntry(open);
    },
    close
  };
}
