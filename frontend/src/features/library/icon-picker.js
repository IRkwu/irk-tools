import { ICON_CATEGORIES, iconSections } from './catalog-icons.js';
import { el, icon } from '../../shared/dom.js';

const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;
const REOPEN_GUARD_MS = 200;
const GRID_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

export function createIconPicker(popover) {
  let anchor = null;
  let selected = null;
  let onPick = null;
  let query = '';
  let category = 'all';
  let closedAt = 0;

  const search = el('input', { id: 'library-icon-search', type: 'search', placeholder: 'Buscar ícono', 'aria-label': 'Buscar ícono', autocomplete: 'off' });
  const chips = el('div', { class: 'picker-chips', role: 'group', 'aria-label': 'Categorías' });
  const results = el('div', { class: 'picker-results', id: 'library-icon-results' });
  popover.replaceChildren(el('div', { class: 'icon-picker' }, el('div', { class: 'search-box' }, icon('search'), search), chips, results));

  const gridButtons = () => [...results.querySelectorAll('[data-pick]')];
  const isOpen = () => popover.matches(':popover-open');

  function renderChips() {
    const entries = [{ id: 'all', label: 'Todos' }, ...ICON_CATEGORIES];
    chips.replaceChildren(...entries.map(entry => el('button', {
      type: 'button',
      'data-icon-category': entry.id,
      'aria-pressed': String(category === entry.id)
    }, entry.label)));
  }

  function pickButton(item) {
    const isSelected = item.id === selected;
    return el('button', {
      class: `picker-icon${isSelected ? ' is-selected' : ''}`,
      type: 'button',
      'data-pick': item.id,
      title: item.label,
      'aria-label': item.label,
      'aria-pressed': String(isSelected),
      tabindex: -1
    }, icon(item.id));
  }

  function renderResults() {
    const sections = iconSections(query, category);
    if (!sections.length) {
      results.replaceChildren(el('p', { class: 'picker-empty' }, `No hay íconos para “${query.trim()}”.`));
      return;
    }
    const showHeadings = Boolean(query.trim()) || category === 'all';
    results.replaceChildren(...sections.map(section => el('section', { class: 'picker-section' },
      showHeadings ? el('h3', {}, section.label) : null,
      el('div', { class: 'picker-grid', role: 'group', 'aria-label': section.label }, section.icons.map(pickButton)))));
    const buttons = gridButtons();
    (buttons.find(button => button.classList.contains('is-selected')) ?? buttons[0]).tabIndex = 0;
  }

  function position() {
    const rect = anchor.getBoundingClientRect();
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const below = rect.bottom + POPOVER_GAP;
    const top = below + height <= window.innerHeight - VIEWPORT_MARGIN ? below : rect.top - height - POPOVER_GAP;
    popover.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN))}px`;
    popover.style.top = `${Math.max(VIEWPORT_MARGIN, Math.min(top, window.innerHeight - height - VIEWPORT_MARGIN))}px`;
  }

  function pick(id) {
    const handler = onPick;
    popover.hidePopover();
    handler?.(id);
  }

  function rowTarget(buttons, current, direction) {
    const rect = current.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const candidates = buttons.filter(button => {
      const top = button.getBoundingClientRect().top;
      return direction > 0 ? top > rect.top + 4 : top < rect.top - 4;
    });
    if (!candidates.length) return null;
    const tops = candidates.map(button => button.getBoundingClientRect().top);
    const rowTop = direction > 0 ? Math.min(...tops) : Math.max(...tops);
    const distance = button => {
      const box = button.getBoundingClientRect();
      return Math.abs(box.left + box.width / 2 - center);
    };
    return candidates
      .filter(button => Math.abs(button.getBoundingClientRect().top - rowTop) < 4)
      .sort((first, second) => distance(first) - distance(second))[0];
  }

  function moveFocus(current, key) {
    const buttons = gridButtons();
    const index = buttons.indexOf(current);
    const targets = {
      ArrowLeft: () => buttons[index - 1],
      ArrowRight: () => buttons[index + 1],
      Home: () => buttons[0],
      End: () => buttons.at(-1),
      ArrowUp: () => rowTarget(buttons, current, -1),
      ArrowDown: () => rowTarget(buttons, current, 1)
    };
    const target = targets[key]();
    if (!target) return;
    buttons.forEach(button => { button.tabIndex = -1; });
    target.tabIndex = 0;
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
  }

  popover.addEventListener('click', event => {
    const pickTarget = event.target.closest('[data-pick]');
    if (pickTarget) {
      pick(pickTarget.dataset.pick);
      return;
    }
    const chip = event.target.closest('[data-icon-category]');
    if (!chip) return;
    category = chip.dataset.iconCategory;
    query = '';
    search.value = '';
    renderChips();
    results.scrollTop = 0;
    renderResults();
  });

  search.addEventListener('input', () => {
    query = search.value;
    results.scrollTop = 0;
    renderResults();
  });

  popover.addEventListener('keydown', event => {
    const pickTarget = event.target.closest('[data-pick]');
    if (pickTarget && GRID_KEYS.has(event.key)) {
      event.preventDefault();
      moveFocus(pickTarget, event.key);
    }
    if (event.target !== search) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      results.querySelector('[data-pick][tabindex="0"]')?.focus();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const first = results.querySelector('[data-pick]');
      if (first && query.trim()) pick(first.dataset.pick);
    }
  });

  popover.addEventListener('beforetoggle', event => {
    if (event.newState !== 'closed') return;
    closedAt = performance.now();
    anchor?.setAttribute('aria-expanded', 'false');
  });

  window.addEventListener('resize', () => {
    if (isOpen()) position();
  });

  return {
    open(trigger, current, handler) {
      if (trigger === anchor && !isOpen() && performance.now() - closedAt < REOPEN_GUARD_MS) return;
      if (isOpen()) popover.hidePopover();
      anchor = trigger;
      selected = current;
      onPick = handler;
      query = '';
      category = 'all';
      search.value = '';
      renderChips();
      renderResults();
      popover.showPopover();
      position();
      anchor.setAttribute('aria-expanded', 'true');
      results.querySelector('.is-selected')?.scrollIntoView({ block: 'center' });
      search.focus();
    },
    close() {
      if (isOpen()) popover.hidePopover();
    }
  };
}
