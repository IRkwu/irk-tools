import { meetsMinimumSelection } from './trim-logic.js';

export const MAX_MEDIA_BYTES = 5 * 1024 ** 3;
export const MAX_VIDEO_BYTES = 75 * 1024 ** 3;

export function parseTime(value) {
  const text = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    if (Number.isFinite(seconds)) return seconds;
  }
  const match = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d{1,3})?)$/.exec(text);
  if (match) {
    const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    if (Number.isFinite(seconds)) return seconds;
  }
  throw new Error('Usa segundos o HH:MM:SS.mmm.');
}

export function collectAudioOptions(form) {
  const format = form.elements.format.value;
  const quality = form.elements.quality?.value;
  return format === 'wav' || format === 'flac' || !quality ? { format } : { format, quality };
}

export function collectTrimOptions(form) {
  const start = parseTime(form.elements.start.value);
  const end = parseTime(form.elements.end.value);
  if (start < 0 || end < 0 || start >= end) {
    throw new Error('El inicio debe ser igual o mayor que 0 y menor que el fin.');
  }
  if (!meetsMinimumSelection(start, end)) {
    throw new Error('La selección debe durar al menos 0,1 s.');
  }
  return { start, end, mode: form.elements.mode?.value ?? 'keep' };
}
