import { el } from '../../shared/dom.js';
import { activeCueIndex, activeWordIndex, shownTexts } from './cues-logic.js';
import { BOX_PADDING, MAX_LINE_RATIO, displayWord, lineBreaks } from './style-logic.js';
import { fontUrl } from './subtitles-api.js';

const loading = new Map();

export const fontFamily = id => `irk-subtitulos-${id}`;

function loadFont(id) {
  if (!loading.has(id)) {
    const face = new FontFace(fontFamily(id), `url("${fontUrl(id)}")`);
    document.fonts.add(face);
    loading.set(id, face.load().catch(() => {
      document.fonts.delete(face);
      loading.delete(id);
    }));
  }
  return loading.get(id);
}

export function loadFonts(fonts) {
  return Promise.all(fonts.map(font => loadFont(font.id)));
}

export function createCaption({ frame, fonts }) {
  let size = null;
  const lines = el('p', { class: 'sub-lines' });
  const element = el('div', { class: 'sub-caption', 'aria-hidden': 'true' }, lines);
  const pen = document.createElement('canvas').getContext('2d');
  const factors = new Map(fonts.map(font => [font.id, font.factor]));
  let drawn = {};
  frame.append(element);

  function breaks(cue, style) {
    pen.font = `${style.size}px "${fontFamily(style.font)}"`;
    const texts = shownTexts(cue).map(text => displayWord(text, style.uppercase));
    return lineBreaks(texts, text => pen.measureText(text).width, size.width * MAX_LINE_RATIO);
  }

  function paintStyle(style, scale) {
    const margin = `${style.margin * scale}px`;
    const padding = style.box ? style.size * BOX_PADDING * scale : 0;
    Object.assign(element.style, {
      top: style.position === 'top' ? margin : style.position === 'center' ? '50%' : 'auto',
      bottom: style.position === 'bottom' ? margin : 'auto',
      transform: style.position === 'center' ? 'translateY(-50%)' : 'none'
    });
    Object.assign(lines.style, {
      fontFamily: `"${fontFamily(style.font)}", sans-serif`,
      fontSize: `${style.size * scale}px`,
      lineHeight: String(factors.get(style.font) ?? 1.2),
      color: style.color,
      webkitTextStroke: style.stroke ? `${style.stroke * 2 * scale}px ${style.stroke_color}` : '0',
      textShadow: style.shadow && !style.box ? `0 ${style.shadow * scale}px 0 #000` : 'none',
      margin: `${-padding}px`,
      padding: `${padding}px`,
      background: style.box ? `rgb(0 0 0 / ${style.box_opacity}%)` : 'none'
    });
  }

  function paintWords(cue, style, active) {
    const starts = new Set(breaks(cue, style));
    const rows = [];
    shownTexts(cue).forEach((text, index) => {
      if (index === 0 || starts.has(index)) rows.push(el('span', { class: 'sub-line' }));
      else rows.at(-1).append(' ');
      const shown = el('span', {}, displayWord(text, style.uppercase));
      if (index === active) shown.style.color = cue.highlight_color ?? style.highlight_color;
      rows.at(-1).append(shown);
    });
    lines.replaceChildren(...rows);
  }

  return {
    breaks,
    invalidate() {
      drawn = {};
    },
    setSize(next) {
      size = next;
      drawn = {};
    },
    draw(time, cues, style) {
      const scale = frame.clientHeight / size.height;
      const index = activeCueIndex(cues, time);
      const cue = cues[index] ?? null;
      const active = cue && style.highlight ? activeWordIndex(cue, time) : -1;
      if (drawn.cue === cue && drawn.style === style && drawn.active === active && drawn.scale === scale) return;
      drawn = { cue, style, active, scale };
      element.hidden = !cue;
      if (!cue) return;
      paintStyle(style, scale);
      paintWords(cue, style, active);
    }
  };
}
