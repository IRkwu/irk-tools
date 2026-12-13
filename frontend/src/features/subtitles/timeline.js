import { el } from '../../shared/dom.js';
import { clock } from '../../shared/time.js';
import { cueEnd, cueStart, picksSeveral, shownText } from './cues-logic.js';

const MIN_PX_PER_SECOND = 45;
const LABEL_PX = 64;
const RULER_STEPS = [1, 2, 5, 10, 30, 60, 120, 300];
const DRAG_THRESHOLD_PX = 3;

export function rulerStep(pxPerSecond) {
  return RULER_STEPS.find(step => step * pxPerSecond >= LABEL_PX) ?? RULER_STEPS.at(-1);
}

export function createTimeline({ duration, onSeek, onSelect, onPick, onDragStart, onDrag, onDragEnd }) {
  const blocks = el('div', { class: 'sub-blocks' });
  const ruler = el('div', { class: 'sub-ruler', 'aria-hidden': 'true' });
  const head = el('div', { class: 'sub-head' });
  const track = el('div', { class: 'sub-track' }, blocks, ruler, head);
  const element = el('div', { class: 'sub-timeline', role: 'group', 'aria-label': 'Línea de tiempo' }, track);
  let drag = null;
  let suppressClick = false;

  const percent = seconds => `${seconds / duration * 100}%`;

  function place(block, cue) {
    block.style.left = percent(cueStart(cue));
    block.style.width = percent(cueEnd(cue) - cueStart(cue));
    block.querySelector('.sub-block-text').textContent = shownText(cue);
    block.classList.toggle('has-color', Boolean(cue.highlight_color));
    block.style.setProperty('--mark', cue.highlight_color ?? '');
  }

  function layout() {
    const width = Math.max(element.clientWidth, duration * MIN_PX_PER_SECOND);
    track.style.width = `${width}px`;
    const step = rulerStep(width / duration);
    ruler.replaceChildren(...Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => {
      const label = el('span', {}, clock(index * step));
      label.style.left = percent(index * step);
      return label;
    }));
  }

  function timeAt(clientX) {
    const box = track.getBoundingClientRect();
    return Math.min(Math.max((clientX - box.left) / box.width, 0), 1) * duration;
  }

  element.addEventListener('pointerdown', event => {
    const block = event.target.closest('.sub-block');
    suppressClick = false;
    if (!block || event.button !== 0) return;
    if (event.pointerType !== 'mouse' && !block.classList.contains('is-active')) return;
    const index = Number(block.dataset.index);
    drag = { index, block, edge: event.target.dataset.edge ?? 'move', x: event.clientX, moved: false };
    block.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointermove', event => {
    if (!drag) return;
    const distance = event.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(distance) <= DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      onSelect(drag.index);
      onDragStart();
    }
    onDrag(drag.index, drag.edge, distance / track.clientWidth * duration);
  });
  function stopDrag() {
    if (!drag) return;
    suppressClick = drag.moved;
    const { moved } = drag;
    drag = null;
    if (moved) onDragEnd();
  }
  element.addEventListener('pointerup', stopDrag);
  element.addEventListener('pointercancel', stopDrag);
  element.addEventListener('click', event => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const block = event.target.closest('.sub-block');
    if (picksSeveral(event)) {
      if (block) onPick(Number(block.dataset.index), event.shiftKey);
      return;
    }
    if (block) onSelect(Number(block.dataset.index));
    onSeek(timeAt(event.clientX));
  });

  return {
    element,
    layout,
    setCues(cues) {
      blocks.replaceChildren(...cues.map((cue, index) => {
        const block = el('div', { class: 'sub-block', 'data-index': index },
          el('span', { class: 'sub-handle is-start', 'data-edge': 'start' }),
          el('span', { class: 'sub-block-text' }),
          el('span', { class: 'sub-handle is-end', 'data-edge': 'end' }));
        place(block, cue);
        return block;
      }));
    },
    updateCue(index, cue) {
      place(blocks.children[index], cue);
    },
    setPicked(picked) {
      [...blocks.children].forEach((block, index) => block.classList.toggle('is-active', picked.includes(index)));
    },
    setTime(time, follow) {
      head.style.left = percent(Math.min(time, duration));
      if (!follow || drag) return;
      const x = time / duration * track.clientWidth;
      if (x < element.scrollLeft || x > element.scrollLeft + element.clientWidth - 24) element.scrollLeft = x - 24;
    }
  };
}
