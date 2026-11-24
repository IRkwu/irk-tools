export const MIN_SELECTION_SECONDS = 0.1;
export const MIN_OUTPUT_SECONDS = 0.5;
const SEEK_TOLERANCE_SECONDS = 0.05;
const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200];

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function roundTime(value) {
  return Math.round(value * 1000) / 1000;
}

export function meetsMinimumSelection(start, end) {
  return Math.round((end - start) * 1000) >= Math.round(MIN_SELECTION_SECONDS * 1000);
}

export function clampEdge({ start, end }, edge, value, duration) {
  if (edge === 'start') return { start: roundTime(clamp(value, 0, Math.max(0, end - MIN_SELECTION_SECONDS))), end };
  return { start, end: roundTime(clamp(value, Math.min(duration, start + MIN_SELECTION_SECONDS), duration)) };
}

export function moveSelection({ start, end }, delta, duration) {
  const length = end - start;
  const next = clamp(start + delta, 0, duration - length);
  return { start: roundTime(next), end: roundTime(next + length) };
}

export function outputDuration({ start, end, mode, duration }) {
  return mode === 'delete' ? Math.max(0, duration - (end - start)) : end - start;
}

export function coversWholeFile(selection) {
  return selection.mode === 'delete' && outputDuration(selection) < MIN_OUTPUT_SECONDS;
}

export function previewStart({ start, end, mode }) {
  if (mode === 'keep') return start;
  return start > 0 ? 0 : end;
}

export function previewStep({ time, start, end, mode, duration }) {
  if (mode === 'keep') return time >= end ? { stop: true } : {};
  if (time >= start && time < end - SEEK_TOLERANCE_SECONDS) return end >= duration ? { stop: true } : { seek: end };
  return time >= duration ? { stop: true } : {};
}

export function formatTimecode(seconds) {
  const total = Math.floor(seconds * 1000 + 1e-6);
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor(total / 60000) % 60;
  const rest = Math.floor(total / 1000) % 60;
  const pad = value => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(rest)}.${String(total % 1000).padStart(3, '0')}`;
}

export function rulerTicks(duration, maximum = 7) {
  const step = RULER_STEPS.find(value => value >= duration / maximum) ?? RULER_STEPS.at(-1);
  const ticks = [];
  for (let time = 0; time < duration - step / 4; time += step) ticks.push(time);
  return ticks;
}

export function peaksFromSamples(samples, buckets) {
  const size = Math.max(1, Math.ceil(samples.length / buckets));
  const values = [];
  for (let index = 0; index < samples.length; index += size) {
    let peak = 0;
    const last = Math.min(samples.length, index + size);
    for (let position = index; position < last; position += 1) peak = Math.max(peak, Math.abs(samples[position]));
    values.push(peak);
  }
  const highest = Math.max(0, ...values);
  return highest === 0 ? values : values.map(value => Math.round(value / highest * 1000) / 1000);
}
