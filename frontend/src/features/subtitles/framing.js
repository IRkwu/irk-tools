export const MAX_ZOOM = 5;
export const ORIGINAL_FRAMING = { format: 'original', zoom: 1, x: 0, y: 0 };

const OUTPUT_SIZES = {
  vertical: { width: 1080, height: 1920 },
  horizontal: { width: 1920, height: 1080 }
};

const between = (value, low, high) => Math.min(Math.max(value, low), high);

export const canFrame = framing => framing.format in OUTPUT_SIZES;
export const sameFraming = (a, b) => a.format === b.format && a.zoom === b.zoom && a.x === b.x && a.y === b.y;
export const outputSize = (framing, source) => OUTPUT_SIZES[framing.format] ?? source;

function pictureSize({ zoom }, source, output) {
  const scale = Math.min(output.width / source.width, output.height / source.height) * zoom;
  return { width: source.width * scale / output.width, height: source.height * scale / output.height };
}

export function clampFraming(framing, source) {
  if (!canFrame(framing)) return ORIGINAL_FRAMING;
  const zoom = between(framing.zoom, 1, MAX_ZOOM);
  const picture = pictureSize({ zoom }, source, outputSize(framing, source));
  const limitX = Math.abs(picture.width - 1) / 2;
  const limitY = Math.abs(picture.height - 1) / 2;
  return { format: framing.format, zoom, x: between(framing.x, -limitX, limitX), y: between(framing.y, -limitY, limitY) };
}

export function pictureBox(framing, source) {
  const { zoom, x, y } = clampFraming(framing, source);
  const { width, height } = pictureSize({ zoom }, source, outputSize(framing, source));
  return { left: 0.5 + x - width / 2, top: 0.5 + y - height / 2, width, height };
}

export function moveFraming(framing, source, x, y) {
  return clampFraming({ ...framing, x: framing.x + x, y: framing.y + y }, source);
}

export function zoomFraming(framing, source, value, at = { x: 0, y: 0 }) {
  const zoom = between(value, 1, MAX_ZOOM);
  const ratio = zoom / framing.zoom;
  return clampFraming({ ...framing, zoom, x: at.x - (at.x - framing.x) * ratio, y: at.y - (at.y - framing.y) * ratio }, source);
}
