import { el } from '../../shared/dom.js';
import { fontFamily } from './caption.js';
import { createColorPicker } from './color-picker.js';
import { canFrame } from './framing.js';
import { PRESETS, styleRanges } from './style-logic.js';

export const WORD_OPTIONS = [
  { value: 1, label: '1', detail: 'Una a una' },
  { value: 3, label: 'Hasta 3', detail: 'Tipo TikTok' },
  { value: 6, label: 'Hasta 6', detail: 'Frases' }
];

const POSITIONS = [{ value: 'top', label: 'Arriba' }, { value: 'center', label: 'Centro' }, { value: 'bottom', label: 'Abajo' }];

export function createSegments({ name, label, options, value, onChange }) {
  const inputs = options.map(option => el('input', { type: 'radio', name, value: option.value, checked: option.value === value }));
  const element = el('div', { class: 'quality-segments', role: 'radiogroup', 'aria-label': label },
    options.map((option, index) => el('label', {}, inputs[index], ` ${option.label}`, option.detail && el('small', {}, option.detail))));
  element.addEventListener('change', () => onChange(options[inputs.findIndex(input => input.checked)].value));
  return {
    element,
    set(next) {
      inputs.forEach((input, index) => { input.checked = options[index].value === next; });
    }
  };
}

function createTabs(panes) {
  const buttons = panes.map(({ id, title }) => el('button', { type: 'button', role: 'tab', 'aria-controls': `sub-pane-${id}` }, title));
  const parts = panes.map(({ id, title, content }) => el('div', { class: `style-pane is-${id}`, id: `sub-pane-${id}`, role: 'group', 'aria-label': title },
    el('p', { class: 'sub-group-title' }, title), content));
  const tabs = el('div', { class: 'style-tabs', role: 'tablist', 'aria-label': 'Opciones de estilo' }, buttons);

  function open(current) {
    buttons.forEach((button, index) => {
      button.setAttribute('aria-selected', String(index === current));
      button.setAttribute('tabindex', index === current ? '0' : '-1');
      parts[index].classList.toggle('is-open', index === current);
    });
  }

  buttons.forEach((button, index) => button.addEventListener('click', () => open(index)));
  tabs.addEventListener('keydown', event => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = (buttons.indexOf(event.target) + move + buttons.length) % buttons.length;
    open(next);
    buttons[next].focus();
  });
  open(0);
  return [tabs, el('div', { class: 'style-panes' }, parts)];
}

export function createStylePanel({ source, fonts, onStyle, onCueColor, onCueColorOpen, onPreset, onWords, onFormat, onZoom }) {
  const updates = [];
  const sliders = [];
  const picker = createColorPicker();

  function range(label, key, unit) {
    const input = el('input', { type: 'range' });
    const output = el('output');
    const name = el('span', {}, label);
    const row = el('label', { class: 'sub-row' }, name, el('span', { class: 'sub-range' }, input, output));
    input.addEventListener('input', () => onStyle({ [key]: Number(input.value) }));
    sliders.push({ key, input });
    updates.push(style => {
      input.value = style[key];
      output.textContent = `${style[key]} ${unit}`;
    });
    return { row, name, input };
  }

  function color(label, key) {
    const code = el('span');
    const button = el('button', { class: 'color-button', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, el('span', { class: 'color-dot' }), code);
    let value = null;
    picker.attach(button, { label, value: () => value, onPick: next => onStyle({ [key]: next }) });
    updates.push(style => {
      value = style[key];
      code.textContent = value.toUpperCase();
      button.setAttribute('aria-label', `${label}: ${code.textContent}`);
      button.style.setProperty('--swatch', value);
      picker.sync(button, value);
    });
    return el('div', { class: 'sub-row' }, el('span', {}, label), el('span', {}, button));
  }

  function createCueColor() {
    const code = el('span');
    const button = el('button', { class: 'color-button', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, el('span', { class: 'color-dot' }), code);
    const removeButton = el('button', { class: 'text-button', type: 'button' }, 'Quitar');
    const title = el('span', {}, 'Color propio');
    const row = el('div', { class: 'sub-row' }, title, el('span', { class: 'sub-own-color' }, button, removeButton));
    let value = null;
    let own = null;
    const attach = opener => picker.attach(opener, { label: 'Color propio', value: () => value, isSet: () => Boolean(own), onPick: onCueColor, onOpen: onCueColorOpen });
    attach(button);
    removeButton.addEventListener('click', () => {
      onCueColor(null);
      button.focus();
    });
    return {
      row,
      attach,
      update(cues, style) {
        const colors = new Set(cues.map(cue => cue.highlight_color));
        const mixed = colors.size > 1;
        const several = cues.length > 1;
        row.hidden = !cues.length || !style.highlight;
        own = mixed ? null : cues[0]?.highlight_color;
        value = own ?? style.highlight_color;
        title.textContent = several ? `Color propio (${cues.length})` : 'Color propio';
        code.textContent = mixed ? 'Varios' : own ? own.toUpperCase() : 'Elegir';
        removeButton.hidden = !own && !mixed;
        button.classList.toggle('is-empty', !own);
        button.setAttribute('aria-label', `Color propio ${several ? `de los ${cues.length} subtítulos seleccionados` : 'del subtítulo seleccionado'}: ${own || mixed ? code.textContent : 'sin elegir'}`);
        button.style.setProperty('--swatch', value);
        picker.sync(button, value);
      }
    };
  }

  function toggle(title, key, detail) {
    const input = el('input', { class: 'switch-input', type: 'checkbox', role: 'switch' });
    const note = el('small');
    input.addEventListener('change', () => onStyle({ [key]: input.checked }));
    updates.push(style => {
      input.checked = style[key];
      note.textContent = detail(style);
    });
    return el('label', { class: 'switch-card' }, el('span', { class: 'switch-copy' }, el('strong', {}, title), note), input);
  }

  function shownWhen(row, visible) {
    updates.push(style => { row.hidden = !visible(style); });
    return row;
  }

  function zoomButton(text, change, label = null) {
    const button = el('button', { type: 'button', 'aria-label': label }, text);
    button.addEventListener('click', () => onZoom(change));
    return button;
  }

  const cueColor = createCueColor();
  const formats = [
    { value: 'original', label: 'Original', detail: `${source.width} × ${source.height}` },
    { value: 'vertical', label: 'Vertical', detail: '9:16 · TikTok' },
    { value: 'horizontal', label: 'Horizontal', detail: '16:9' }
  ];
  const format = createSegments({ name: 'subtitle_format', label: 'Formato', options: formats, onChange: onFormat });
  const zoom = el('output');
  const zoomRow = el('div', { class: 'sub-zoom-row', role: 'group', 'aria-label': 'Zoom del video' }, el('span', {}, 'Zoom'),
    zoomButton('−', 'out', 'Alejar'), zoom, zoomButton('+', 'in', 'Acercar'), zoomButton('Restablecer', 'reset'));
  const presets = PRESETS.map(preset => {
    const sample = el('b', {}, preset.sample);
    sample.style.fontFamily = `"${fontFamily(preset.style.font)}", sans-serif`;
    sample.style.color = preset.style.highlight ? preset.style.highlight_color : preset.style.color;
    const button = el('button', { type: 'button', 'aria-pressed': 'false' }, sample, el('small', {}, preset.label));
    button.addEventListener('click', () => onPreset(preset.id));
    return button;
  });
  const words = createSegments({ name: 'subtitle_words', label: 'Palabras por subtítulo', options: WORD_OPTIONS, onChange: onWords });
  const font = el('select', { 'aria-label': 'Fuente' }, fonts.map(item => el('option', { value: item.id }, item.name)));
  font.addEventListener('change', () => onStyle({ font: font.value }));
  updates.push(style => { font.value = style.font; });
  const position = createSegments({ name: 'subtitle_position', label: 'Posición', options: POSITIONS, onChange: value => onStyle({ position: value }) });
  updates.push(style => position.set(style.position));
  const margin = range('Desde abajo', 'margin', 'px');
  updates.push(style => { margin.name.textContent = style.position === 'top' ? 'Desde arriba' : 'Desde abajo'; });
  const shadow = range('Sombra', 'shadow', 'px');
  updates.push(style => { shadow.input.disabled = style.box; });

  const element = el('div', { class: 'sub-style' },
    el('div', { class: 'style-top' },
      el('div', { class: 'format-strip' }, el('div', {}, el('p', { class: 'field-label' }, 'Formato'), format.element), zoomRow),
      el('div', { class: 'quick-box' }, el('p', { class: 'field-label' }, 'Estilo rápido'), el('div', { class: 'sub-presets' }, presets))),
    createTabs([
      {
        id: 'text',
        title: 'Texto',
        content: [
          el('div', {}, el('p', { class: 'field-label' }, 'Palabras por subtítulo'), words.element),
          toggle('Mayúsculas', 'uppercase', style => style.uppercase ? 'Todo el texto en mayúsculas' : 'Como está escrito'),
          el('label', { class: 'sub-row' }, el('span', {}, 'Fuente'), font),
          range('Tamaño', 'size', 'px').row
        ]
      },
      {
        id: 'color',
        title: 'Color y borde',
        content: [
          color('Color', 'color'),
          range('Contorno', 'stroke', 'px').row,
          shownWhen(color('Color contorno', 'stroke_color'), style => style.stroke > 0),
          toggle('Resaltar la palabra que se dice', 'highlight', style => style.highlight ? 'Cambia de color palabra por palabra' : 'Todo el subtítulo del mismo color'),
          shownWhen(color('Color general', 'highlight_color'), style => style.highlight),
          cueColor.row
        ]
      },
      {
        id: 'place',
        title: 'Fondo y posición',
        content: [
          el('div', {}, el('p', { class: 'field-label' }, 'Posición'), position.element),
          shownWhen(margin.row, style => style.position !== 'center'),
          shadow.row,
          toggle('Caja de fondo', 'box', style => style.box ? `Negra al ${style.box_opacity} % · sin sombra` : 'Sin caja'),
          shownWhen(range('Opacidad', 'box_opacity', '%').row, style => style.box)
        ]
      }
    ]),
    picker.element);

  return {
    element,
    attachCueColor: cueColor.attach,
    updateCueColor: cueColor.update,
    closeCueColor: () => picker.close(onCueColor),
    closeColors: () => picker.close(),
    isChoosing: picker.isOpen,
    setSize(size) {
      const ranges = styleRanges(size);
      sliders.forEach(({ key, input }) => {
        [input.min, input.max] = ranges[key];
      });
    },
    update({ style, preset, words: perCue, framing }) {
      updates.forEach(apply => apply(style));
      words.set(perCue);
      format.set(framing.format);
      zoomRow.hidden = !canFrame(framing);
      zoom.textContent = `${Math.round(framing.zoom * 100)} %`;
      presets.forEach((button, index) => button.setAttribute('aria-pressed', String(PRESETS[index].id === preset)));
    }
  };
}
