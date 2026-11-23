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

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(seconds)} s`;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = seconds % 60;
  const sec = rest.toFixed(2).padStart(5, '0');
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${sec}`;
}

export function collectAudioOptions(form) {
  return { quality: form.elements.quality.value };
}

export function collectTrimOptions(form) {
  const start = parseTime(form.elements.start.value);
  const end = parseTime(form.elements.end.value);
  if (start < 0 || end < 0 || start >= end) {
    throw new Error('El inicio debe ser igual o mayor que 0 y menor que el fin.');
  }
  return { start, end };
}
