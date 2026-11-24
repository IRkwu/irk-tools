export { clock } from '../../shared/time.js';

export function formatElapsed(seconds) {
  const whole = Math.max(Math.round(seconds), 0);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes} min ${whole % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function activeSegmentIndex(segments, time) {
  let low = 0;
  let high = segments.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (segments[middle].start <= time) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

export function splitMatches(text, query) {
  const needle = query.trim();
  if (!needle) return [{ text, match: false }];
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const parts = [];
  let cursor = 0;
  for (const found of text.matchAll(pattern)) {
    if (found.index > cursor) parts.push({ text: text.slice(cursor, found.index), match: false });
    parts.push({ text: found[0], match: true });
    cursor = found.index + found[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts.length ? parts : [{ text, match: false }];
}

export function fullText(segments) {
  return segments.map(segment => segment.text).join('\n');
}

export function countWords(segments) {
  return segments.reduce((total, segment) => total + segment.text.trim().split(/\s+/).filter(Boolean).length, 0);
}

export const TRANSCRIBE_MODELS = [
  { id: 'base', name: 'Base', speed: 3, accuracy: 1, description: 'El más rápido; para revisar algo a grandes rasgos.' },
  { id: 'small', name: 'Small', speed: 2, accuracy: 2, description: 'Equilibrado. Es la opción por defecto.', tag: 'Recomendado' },
  { id: 'turbo', name: 'Turbo', speed: 1, accuracy: 3, description: 'El más preciso; tarda más y usa más memoria.' }
];

const SPEED_FACTORS = {
  gpu: { base: 40, small: 20, turbo: 8 },
  cpu: { base: 8, small: 3, turbo: 1 }
};
const PROCESSOR_PREFIXES = [/^NVIDIA GeForce /i, /^NVIDIA /i, /^AMD /i, /^Intel\(R\) Core\(TM\) /i, /^Intel\(R\) /i];
const PROCESSOR_SUFFIXES = [/ \d+-Core Processor$/i, / CPU @ .*$/i, / Processor$/i];

export function estimateTranscriptionSeconds(duration, model, device) {
  const factor = SPEED_FACTORS[device]?.[model];
  if (!factor || !(duration > 0)) return null;
  return duration / factor;
}

export function formatEstimate(seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return '< 1 min';
  if (minutes < 60) return `≈ ${minutes} min`;
  return `≈ ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function shortProcessorName(name) {
  if (!name) return '';
  let short = name.trim().replace(/\s+/g, ' ');
  const prefix = PROCESSOR_PREFIXES.find(pattern => pattern.test(short));
  if (prefix) short = short.replace(prefix, '');
  for (const suffix of PROCESSOR_SUFFIXES) short = short.replace(suffix, '');
  return short;
}

export function describeProcessor(hardware, device) {
  if (hardware === undefined) return { name: 'Detectando procesador…', status: '', short: '—', full: '', tone: 'idle' };
  if (hardware === null) {
    const label = device === 'gpu' ? 'GPU' : 'CPU';
    return { name: 'Procesador no detectado', status: device === 'gpu' ? 'Se intentará usar la GPU' : 'Usando el procesador · más lento', short: label, full: label, tone: 'idle' };
  }
  const { gpu } = hardware;
  const cpu = hardware.cpu ?? {};
  if (device === 'gpu' && gpu) {
    const memory = gpu.memory_mb ? ` · ${Math.round(gpu.memory_mb / 1024)} GB` : '';
    return { name: `${gpu.name}${memory}`, status: 'GPU detectada', short: shortProcessorName(gpu.name), full: gpu.name, tone: 'ok' };
  }
  const threads = cpu.cores ? ` · ${cpu.cores} hilos` : '';
  return {
    name: cpu.name ? `${cpu.name}${threads}` : 'Procesador',
    status: gpu ? 'Usando el procesador · más lento' : 'No se detectó una GPU compatible',
    short: cpu.name ? shortProcessorName(cpu.name) : 'CPU',
    full: cpu.name ?? 'CPU',
    tone: gpu ? 'ok' : 'warn'
  };
}

export function transcriptOutputName(name) {
  return `${name.replace(/\.[^.]+$/, '')}.txt`;
}

export function transcribeOutputDetail(language, model) {
  return `TXT y SRT · ${language} · Whisper ${model}`;
}

export function collectTranscribeOptions(form) {
  return {
    model: form.elements.model.value,
    language: form.elements.language.value,
    skip_silence: form.elements.skip_silence.checked,
    device: form.elements.device.value
  };
}
