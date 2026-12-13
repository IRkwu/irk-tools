import { el } from '../../shared/dom.js';
import { canFrame, moveFraming, outputSize, pictureBox, sameFraming, zoomFraming } from './framing.js';

const DRAG_THRESHOLD_PX = 4;
const WHEEL_SPEED = 0.0012;
const BACKDROP_REDUCTION = 8;
const BACKDROP_OVERSCAN = 1.16;
const BACKDROP_BLUR = 0.04;
const HAVE_CURRENT_DATA = 2;

export function createFramingView({ video, source, onChange, onToggle }) {
  const backdrop = el('canvas', { class: 'sub-backdrop', 'aria-hidden': 'true' });
  const pen = backdrop.getContext('2d');
  const hit = el('button', { class: 'sub-hit', type: 'button', tabindex: -1, 'aria-label': 'Reproducir o pausar' });
  const note = el('span', { class: 'sub-drag-note', 'aria-hidden': 'true' }, 'Arrastra para mover · rueda para acercar');
  const element = el('div', { class: 'sub-frame' }, backdrop, video, hit, note);
  const fingers = new Map();
  let framing = null;
  let moved = false;
  let gap = 0;

  function drawBackdrop() {
    if (backdrop.hidden || !(video.readyState >= HAVE_CURRENT_DATA)) return;
    const { width, height } = backdrop;
    const scale = Math.max(width / source.width, height / source.height);
    const shown = { width: source.width * scale, height: source.height * scale };
    pen.drawImage(video, (width - shown.width) / 2, (height - shown.height) / 2, shown.width, shown.height);
  }

  function change(next, key) {
    if (sameFraming(next, framing)) return;
    note.hidden = true;
    onChange(next, key);
  }

  function pointIn(x, y) {
    const box = element.getBoundingClientRect();
    return { x: (x - box.left) / box.width - 0.5, y: (y - box.top) / box.height - 0.5 };
  }

  function pinch() {
    const [first, second] = fingers.values();
    const next = Math.hypot(first.x - second.x, first.y - second.y);
    const middle = pointIn((first.x + second.x) / 2, (first.y + second.y) / 2);
    if (gap) change(zoomFraming(framing, source, framing.zoom * next / gap, middle), 'framing:drag');
    gap = next;
  }

  function setFormat(next, output) {
    const enlarged = BACKDROP_OVERSCAN / BACKDROP_REDUCTION;
    element.style.setProperty('--ratio', String(output.width / output.height));
    element.classList.toggle('can-frame', canFrame(next));
    note.hidden = !canFrame(next);
    backdrop.width = Math.round(output.width * enlarged);
    backdrop.height = Math.round(output.height * enlarged);
  }

  hit.addEventListener('pointerdown', event => {
    if (!fingers.size) moved = false;
    if (!canFrame(framing) || event.button !== 0) return;
    hit.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
    gap = 0;
  });
  hit.addEventListener('pointermove', event => {
    const finger = fingers.get(event.pointerId);
    if (!finger) return;
    const distance = Math.hypot(event.clientX - finger.startX, event.clientY - finger.startY);
    if (!moved && fingers.size === 1 && distance < DRAG_THRESHOLD_PX) return;
    moved = true;
    const x = (event.clientX - finger.x) / element.clientWidth / fingers.size;
    const y = (event.clientY - finger.y) / element.clientHeight / fingers.size;
    Object.assign(finger, { x: event.clientX, y: event.clientY });
    change(moveFraming(framing, source, x, y), 'framing:drag');
    if (fingers.size === 2) pinch();
  });
  for (const type of ['pointerup', 'pointercancel']) {
    hit.addEventListener(type, event => {
      fingers.delete(event.pointerId);
      gap = 0;
    });
  }
  hit.addEventListener('click', () => {
    if (!moved) onToggle();
    moved = false;
  });
  element.addEventListener('wheel', event => {
    if (!canFrame(framing)) return;
    event.preventDefault();
    const zoom = framing.zoom * Math.exp(-event.deltaY * WHEEL_SPEED);
    change(zoomFraming(framing, source, zoom, pointIn(event.clientX, event.clientY)), 'framing:zoom');
  }, { passive: false });
  video.addEventListener('loadeddata', drawBackdrop);
  video.addEventListener('seeked', drawBackdrop);

  return {
    element,
    drawBackdrop,
    layout() {
      backdrop.style.filter = `blur(${element.clientWidth * BACKDROP_BLUR}px) brightness(.6)`;
    },
    update(next) {
      if (framing?.format !== next.format) setFormat(next, outputSize(next, source));
      framing = next;
      const box = pictureBox(next, source);
      for (const side of ['left', 'top', 'width', 'height']) video.style[side] = `${box[side] * 100}%`;
      backdrop.hidden = box.width > 0.999 && box.height > 0.999;
      drawBackdrop();
    }
  };
}
