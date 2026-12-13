export const MAX_LINE_RATIO = 0.86;
export const BOX_PADDING = 0.27;

const LOWERED_MARGIN = 420;

export const PRESETS = [
  {
    id: 'caja',
    label: 'Caja',
    sample: 'Hola',
    style: { font: 'verdana', size: 60, uppercase: false, color: '#ffffff', highlight: false, highlight_color: '#39e508', stroke: 0, stroke_color: '#000000', shadow: 0, box: true, box_opacity: 70, position: 'bottom', margin: 300 }
  },
  {
    id: 'clasico',
    label: 'Clásico',
    sample: 'Hola',
    style: { font: 'segoe-ui', size: 58, uppercase: false, color: '#ffffff', highlight: false, highlight_color: '#39e508', stroke: 3, stroke_color: '#000000', shadow: 3, box: false, box_opacity: 65, position: 'bottom', margin: 140 }
  },
  {
    id: 'karaoke',
    label: 'Karaoke',
    sample: 'Hola',
    style: { font: 'impact', size: 96, uppercase: false, color: '#ffffff', highlight: true, highlight_color: '#ffdd00', stroke: 8, stroke_color: '#101010', shadow: 6, box: false, box_opacity: 65, position: 'bottom', margin: 420 }
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    sample: 'Hola',
    style: { font: 'arial-black', size: 84, uppercase: false, color: '#ffffff', highlight: true, highlight_color: '#25f4ee', stroke: 7, stroke_color: '#000000', shadow: 0, box: false, box_opacity: 65, position: 'center', margin: 360 }
  }
];

const scaleOf = ({ width, height }) => Math.min(width, height) / 1080;

export function presetStyle(id, size) {
  const { style } = PRESETS.find(preset => preset.id === id);
  const scale = scaleOf(size);
  return {
    ...style,
    size: Math.round(style.size * scale),
    stroke: Math.round(style.stroke * scale),
    shadow: Math.round(style.shadow * scale),
    margin: Math.round(style.margin * size.height / 1920)
  };
}

function rescaleStyle(style, from, to) {
  const ratio = scaleOf(to) / scaleOf(from);
  const ranges = styleRanges(to);
  const fit = (key, value) => Math.min(Math.max(Math.round(value), ranges[key][0]), ranges[key][1]);
  return {
    ...style,
    size: fit('size', style.size * ratio),
    stroke: fit('stroke', style.stroke * ratio),
    shadow: fit('shadow', style.shadow * ratio),
    margin: fit('margin', style.margin * to.height / from.height)
  };
}

export function styleForFormat(style, from, to) {
  const scaled = rescaleStyle(style, from, to);
  const turnsVertical = from.width > from.height && to.width < to.height;
  if (!turnsVertical || style.position !== 'center') return scaled;
  return { ...scaled, position: 'bottom', margin: Math.round(LOWERED_MARGIN * to.height / 1920) };
}

export function styleRanges(size) {
  const scale = scaleOf(size);
  const edge = [0, Math.round(14 * scale)];
  return {
    size: [Math.round(24 * scale), Math.round(160 * scale)],
    stroke: edge,
    shadow: edge,
    box_opacity: [20, 100],
    margin: [0, Math.floor(size.height / 2)]
  };
}

export function displayWord(text, uppercase) {
  return uppercase ? text.toUpperCase() : text;
}

export function lineBreaks(texts, measure, maxWidth) {
  const breaks = [];
  let line = '';
  texts.forEach((text, index) => {
    const longer = line ? `${line} ${text}` : text;
    if (line && measure(longer) > maxWidth) {
      breaks.push(index);
      line = text;
    } else {
      line = longer;
    }
  });
  return breaks;
}
