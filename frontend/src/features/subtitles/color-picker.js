import { el, icon } from '../../shared/dom.js';
import { QUICK_COLORS, hexToHsv, hsvToHex, parseHex } from './color-logic.js';

const EDGE_PX = 8;
const GAP_PX = 6;
const KEY_STEP = 0.02;
const KEY_MOVES = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

const fraction = value => Math.min(Math.max(value, 0), 1);

export function createColorPicker() {
  const dot = el('i');
  const shade = el('div', { class: 'color-area', tabindex: 0, role: 'group', 'aria-label': 'Intensidad y brillo. Usa las flechas.' }, dot);
  const hue = el('input', { class: 'color-hue', type: 'range', min: 0, max: 359, 'aria-label': 'Tono' });
  const code = el('input', { type: 'text', maxlength: 7, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Código del color' });
  const dropper = 'EyeDropper' in globalThis
    ? el('button', { type: 'button', title: 'Tomar un color de la pantalla', 'aria-label': 'Tomar un color de la pantalla' }, icon('sub-dropper'))
    : null;
  const quick = QUICK_COLORS.map(({ value, label }) => {
    const button = el('button', { type: 'button', title: label, 'aria-label': label });
    button.style.setProperty('--swatch', value);
    button.addEventListener('click', () => pick(value));
    return button;
  });
  const element = el('div', { class: 'color-pop', popover: 'auto', role: 'dialog' },
    shade, hue, el('div', { class: 'color-line' }, code, dropper),
    el('div', { class: 'color-quick', role: 'group', 'aria-label': 'Colores rápidos' }, quick));
  let opener = null;
  let pressedOpen = false;
  let apply = null;
  let current = '#000000';
  let unset = false;
  let color = hexToHsv(current);

  function paint(hex) {
    current = hex;
    element.style.setProperty('--hue', color.hue);
    element.style.setProperty('--swatch', hex);
    dot.style.left = `${color.saturation * 100}%`;
    dot.style.top = `${(1 - color.value) * 100}%`;
    hue.value = color.hue;
    if (document.activeElement !== code) code.value = hex.toUpperCase();
    quick.forEach((button, index) => button.setAttribute('aria-pressed', String(QUICK_COLORS[index].value === hex)));
  }

  function pick(hex, next = hexToHsv(hex)) {
    const changed = hex !== current || unset;
    unset = false;
    color = next;
    paint(hex);
    if (changed) apply(hex);
  }

  function pickHsv(changes) {
    const next = { ...color, ...changes };
    pick(hsvToHex(next), next);
  }

  function pickAt(event) {
    const box = shade.getBoundingClientRect();
    pickHsv({ saturation: fraction((event.clientX - box.left) / box.width), value: 1 - fraction((event.clientY - box.top) / box.height) });
  }

  function place() {
    const anchor = opener.getBoundingClientRect();
    const below = anchor.bottom + GAP_PX;
    const fits = below + element.offsetHeight + EDGE_PX <= innerHeight;
    const top = fits ? below : anchor.top - element.offsetHeight - GAP_PX;
    element.style.left = `${Math.max(EDGE_PX, Math.min(anchor.left, innerWidth - element.offsetWidth - EDGE_PX))}px`;
    element.style.top = `${Math.max(EDGE_PX, Math.min(top, innerHeight - element.offsetHeight - EDGE_PX))}px`;
  }

  shade.addEventListener('pointerdown', event => {
    shade.setPointerCapture(event.pointerId);
    pickAt(event);
  });
  shade.addEventListener('pointermove', event => {
    if (shade.hasPointerCapture(event.pointerId) && element.matches(':popover-open')) pickAt(event);
  });
  shade.addEventListener('keydown', event => {
    const move = KEY_MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    pickHsv({ saturation: fraction(color.saturation + move[0] * KEY_STEP), value: fraction(color.value + move[1] * KEY_STEP) });
  });
  hue.addEventListener('input', () => pickHsv({ hue: Number(hue.value) }));
  code.addEventListener('input', () => {
    const hex = parseHex(code.value);
    if (hex) pick(hex);
  });
  code.addEventListener('blur', () => { code.value = current.toUpperCase(); });
  dropper?.addEventListener('click', async () => {
    try {
      pick((await new globalThis.EyeDropper().open()).sRGBHex.toLowerCase());
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
    }
  });
  element.addEventListener('toggle', event => {
    if (event.newState === 'closed') opener?.setAttribute('aria-expanded', 'false');
  });

  return {
    element,
    attach(button, { label, value, isSet = () => true, onPick, onOpen }) {
      button.addEventListener('pointerdown', () => { pressedOpen = opener === button && element.matches(':popover-open'); });
      button.addEventListener('click', () => {
        const close = pressedOpen;
        pressedOpen = false;
        if (element.matches(':popover-open')) element.hidePopover();
        if (close) return;
        onOpen?.();
        opener?.setAttribute('aria-expanded', 'false');
        opener = button;
        apply = onPick;
        element.setAttribute('aria-label', `Elegir color: ${label}`);
        color = hexToHsv(value());
        paint(value());
        unset = !isSet();
        element.showPopover();
        place();
        button.setAttribute('aria-expanded', 'true');
      });
    },
    isOpen: () => element.matches(':popover-open'),
    close(onPick = apply) {
      if (onPick === apply && element.matches(':popover-open')) element.hidePopover();
    },
    sync(button, value) {
      if (opener !== button || value === current) return;
      color = hexToHsv(value);
      paint(value);
    }
  };
}
