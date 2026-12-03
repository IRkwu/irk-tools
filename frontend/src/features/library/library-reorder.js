import { slotFromPoint, targetIndex } from './library-logic.js';

const EDGE_PX = 40;
const SCROLL_STEP = 8;

export function createReorderDrag({ root, onDrop }) {
  let drag = null;

  function rowsOf(list) {
    return [...list.querySelectorAll('[data-reorder-id]')];
  }

  function mark(slot) {
    drag.rows.forEach(row => row.classList.remove('is-drop-before', 'is-drop-after'));
    if (slot === drag.from || slot === drag.from + 1) return;
    if (slot < drag.rows.length) drag.rows[slot].classList.add('is-drop-before');
    else drag.rows[drag.rows.length - 1].classList.add('is-drop-after');
  }

  function pageScroller() {
    return document.scrollingElement || document.documentElement;
  }

  function scrolled() {
    return drag.list.scrollTop - drag.startScroll + pageScroller().scrollTop - drag.startPageScroll;
  }

  function update(y) {
    const lifted = { top: drag.origin.top - scrolled(), height: drag.origin.height };
    const others = drag.rows.map(row => (row === drag.row ? lifted : row.getBoundingClientRect()));
    drag.slot = slotFromPoint(others, y);
    drag.row.style.transform = `translateY(${y - drag.startY + scrolled()}px)`;
    mark(drag.slot);
  }

  function autoScroll() {
    if (!drag) return;
    const ownScroll = drag.list.scrollHeight > drag.list.clientHeight;
    const target = ownScroll ? drag.list : pageScroller();
    const box = ownScroll ? drag.list.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    const step = drag.y < box.top + EDGE_PX ? -SCROLL_STEP : drag.y > box.bottom - EDGE_PX ? SCROLL_STEP : 0;
    if (step) {
      target.scrollTop += step;
      update(drag.y);
    }
    drag.frame = requestAnimationFrame(autoScroll);
  }

  function finish(commit) {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.rows.forEach(row => row.classList.remove('is-drop-before', 'is-drop-after'));
    drag.row.classList.remove('is-lifted');
    drag.row.style.transform = '';
    const { kind, from, slot } = drag;
    drag = null;
    if (commit && slot !== null) onDrop(kind, from, targetIndex(from, slot));
  }

  root.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.reorder-handle');
    if (!handle || event.button !== 0) return;
    const list = handle.closest('[data-reorder-list]');
    const row = handle.closest('[data-reorder-id]');
    if (!list || !row) return;
    event.preventDefault();
    finish(false);
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    const rows = rowsOf(list);
    drag = {
      pointerId: event.pointerId,
      kind: list.dataset.reorderList,
      list,
      row,
      rows,
      from: rows.indexOf(row),
      origin: row.getBoundingClientRect(),
      startY: event.clientY,
      startScroll: list.scrollTop,
      startPageScroll: pageScroller().scrollTop,
      y: event.clientY,
      slot: null,
      frame: 0
    };
    row.classList.add('is-lifted');
    drag.frame = requestAnimationFrame(autoScroll);
  });

  root.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.y = event.clientY;
    update(event.clientY);
  });

  root.addEventListener('pointerup', event => {
    if (drag && event.pointerId === drag.pointerId) finish(true);
  });
  root.addEventListener('pointercancel', event => {
    if (drag && event.pointerId === drag.pointerId) finish(false);
  });
  root.addEventListener('lostpointercapture', event => {
    if (drag && event.pointerId === drag.pointerId) finish(false);
  });

  return { cancel: () => finish(false) };
}
