import { clock } from './time.js';

const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200];
const END_MIN_STEPS = 0.45;
const BAR_WIDTH = 3;
const BAR_GAP = 2;
const BAR_MARGIN = 16;
const MAX_MARKS = 7;
const MARK_SPACE = 64;
const END_MIN_PIXELS = 48;
const rulerDurations = new WeakMap();

export function rulerMarks(duration, width = Infinity) {
  if (!(duration > 0)) return [];
  const maximum = Number.isFinite(width) ? Math.min(MAX_MARKS, Math.max(2, Math.floor(width / MARK_SPACE))) : MAX_MARKS;
  const step = RULER_STEPS.find(value => value >= duration / maximum) ?? RULER_STEPS.at(-1);
  const marks = [];
  for (let time = 0; time < duration - step / 4; time += step) marks.push(time);
  const rest = duration - marks.at(-1);
  const tooClose = rest < step * END_MIN_STEPS || (Number.isFinite(width) && rest / duration * width < END_MIN_PIXELS);
  if (marks.length > 1 && tooClose) marks.pop();
  marks.push(duration);
  return marks;
}

export function renderRuler(ruler, duration) {
  if (!rulerDurations.has(ruler) && typeof ResizeObserver === 'function') {
    new ResizeObserver(() => renderRuler(ruler, rulerDurations.get(ruler))).observe(ruler);
  }
  rulerDurations.set(ruler, duration);
  const marks = rulerMarks(duration, ruler.clientWidth > 0 ? ruler.clientWidth : Infinity);
  ruler.replaceChildren(...marks.map((time, index) => {
    const mark = document.createElement('span');
    mark.style.left = `${time / duration * 100}%`;
    mark.textContent = clock(time);
    if (index > 0 && index === marks.length - 1) mark.className = 'is-end';
    return mark;
  }));
}

export function drawPeaks(canvas, peaks, isLit) {
  const box = canvas.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(box.width * ratio);
  const height = Math.round(box.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, box.width, box.height);
  const styles = getComputedStyle(canvas);
  const lit = styles.getPropertyValue('--accent').trim();
  const unlit = styles.getPropertyValue('--dash').trim();
  const middle = box.height / 2;
  if (!peaks?.length) {
    context.fillStyle = unlit;
    context.fillRect(0, middle - 1, box.width, 2);
    return;
  }
  const step = BAR_WIDTH + BAR_GAP;
  const count = Math.max(1, Math.floor(box.width / step));
  for (let index = 0; index < count; index += 1) {
    const first = Math.floor(index / count * peaks.length);
    const last = Math.max(first + 1, Math.ceil((index + 1) / count * peaks.length));
    let peak = 0;
    for (let position = first; position < last && position < peaks.length; position += 1) peak = Math.max(peak, peaks[position]);
    const barHeight = Math.max(2, peak * (box.height - BAR_MARGIN));
    context.fillStyle = isLit((index + 0.5) / count) ? lit : unlit;
    context.fillRect(index * step, middle - barHeight / 2, BAR_WIDTH, barHeight);
  }
}
