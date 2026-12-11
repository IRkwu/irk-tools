import { metadataSuffix } from '../../shared/metadata-texts.js';
import { SAME_ACTION } from '../../shared/same-format.js';
export const MAX_CONVERT_AUDIOS = 20;
export const MAX_CONVERT_AUDIO_BYTES = 1024 ** 3;
export const MAX_CONVERT_AUDIO_BATCH_BYTES = 2 * 1024 ** 3;
export const CONVERT_AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac'];

export const CONVERT_AUDIO_FORMATS = [
  { id: 'mp3', name: 'MP3', description: 'Compatible en todas partes', light: 2, fidelity: 2, qualities: [
    { id: 'vbr', label: 'VBR alta', hint: '≈ 190 kbps', kbps: 190 },
    { id: '320', label: '320 kbps', hint: 'Máxima', kbps: 320 },
    { id: '192', label: '192 kbps', hint: 'Más liviano', kbps: 192 }
  ] },
  { id: 'm4a', name: 'M4A', description: 'Más liviano · Ideal para móviles', light: 3, fidelity: 2, qualities: [
    { id: '256', label: '256 kbps', hint: 'Máxima', kbps: 256 },
    { id: '192', label: '192 kbps', hint: 'Equilibrada', kbps: 192 },
    { id: '128', label: '128 kbps', hint: 'Más liviano', kbps: 128 }
  ] },
  { id: 'opus', name: 'OPUS', description: 'El más liviano · Ideal para voz', light: 3, fidelity: 2, qualities: [
    { id: '128', label: '128 kbps', hint: 'Máxima', kbps: 128 },
    { id: '96', label: '96 kbps', hint: 'Equilibrada', kbps: 96 },
    { id: '48', label: '48 kbps', hint: 'Voz', kbps: 48 }
  ] },
  { id: 'flac', name: 'FLAC', description: 'Sin pérdida · Comprimido', light: 2, fidelity: 3, qualities: [], note: 'FLAC comprime sin perder calidad. No hay calidad que elegir.' },
  { id: 'wav', name: 'WAV', description: 'Sin pérdida · Para editar', light: 1, fidelity: 3, qualities: [], note: 'WAV guarda el audio sin compresión (16 bits). No hay calidad que elegir.' }
];

export const DEFAULT_AUDIO_QUALITY = { mp3: 'vbr', m4a: '192', opus: '96', flac: null, wav: null };

const SAMPLE_RATE = 44100;
const FLAC_RATIO = 0.6;
const EMPTY_DETAIL = 'Audio MP3, M4A, OPUS, FLAC o WAV · Un archivo o un ZIP con el lote';
const findFormat = id => CONVERT_AUDIO_FORMATS.find(format => format.id === id) ?? CONVERT_AUDIO_FORMATS[0];

export function fileExtension(name) {
  const parts = String(name).split('.');
  return parts.length > 1 ? parts.pop().toLowerCase() : '';
}

export function validateAudioFiles(files, existingCount, existingBytes) {
  const accepted = [];
  const errors = new Set();
  let count = existingCount;
  let bytes = existingBytes;
  for (const file of files) {
    if (!CONVERT_AUDIO_EXTENSIONS.includes(fileExtension(file.name))) {
      errors.add('Usa archivos MP3, M4A, WAV, FLAC, OGG, OPUS o AAC.');
    } else if (file.size > MAX_CONVERT_AUDIO_BYTES) {
      errors.add('Cada audio puede pesar hasta 1 GiB.');
    } else if (count >= MAX_CONVERT_AUDIOS) {
      errors.add('Puedes agregar hasta 20 audios.');
    } else if (bytes + file.size > MAX_CONVERT_AUDIO_BATCH_BYTES) {
      errors.add('El lote puede pesar hasta 2 GiB.');
    } else {
      accepted.push(file);
      count += 1;
      bytes += file.size;
    }
  }
  return { accepted, errors: [...errors] };
}

export function collectConvertAudioOptions(form) {
  const format = form.elements.format.value;
  if (format === 'same') return { format, channels: 'original', strip_metadata: true };
  const channels = form.elements.channels.value;
  const strip = form.elements.strip_metadata?.checked ?? true;
  const quality = findFormat(format).qualities.length ? form.elements.quality?.value : null;
  return quality ? { format, quality, channels, strip_metadata: strip } : { format, channels, strip_metadata: strip };
}

export function estimateAudioBatchBytes(entries, format, quality, channels) {
  if (!entries.length || entries.some(entry => !(entry.duration > 0))) return null;
  const spec = findFormat(format);
  const outputChannels = channels === 'mono' ? 1 : 2;
  const kbps = spec.qualities.find(item => item.id === quality)?.kbps ?? 0;
  const total = entries.reduce((sum, entry) => {
    if (spec.id === 'wav') return sum + entry.duration * SAMPLE_RATE * outputChannels * 2;
    if (spec.id === 'flac') return sum + entry.duration * SAMPLE_RATE * outputChannels * 2 * FLAC_RATIO;
    return sum + entry.duration * kbps * 1000 / 8;
  }, 0);
  return Math.round(total);
}

export function audioBatchOutputName(names, format) {
  if (names.length === 0) return 'Archivo de salida';
  if (names.length === 1) return `${names[0].replace(/\.[^.]+$/, '')}.${format}`;
  return 'audios.zip';
}

export function audioBatchDetail(count, format, quality, channels, strip = true) {
  if (!count) return EMPTY_DETAIL;
  const spec = findFormat(format);
  const qualityLabel = spec.qualities.find(item => item.id === quality)?.label
    ?? (spec.id === 'wav' ? 'Sin compresión · 16 bits' : 'Sin pérdida');
  const channelLabel = channels === 'mono' ? 'Mono' : channels === 'stereo' ? 'Estéreo' : '';
  const head = count === 1 ? `Audio ${spec.name}` : `${count} audios ${spec.name}`;
  return [head, qualityLabel, channelLabel, count > 1 ? 'ZIP' : '', metadataSuffix(strip)].filter(Boolean).join(' · ');
}

export function audioActionLabel(count, same = false) {
  if (same) return SAME_ACTION;
  return count === 1 ? 'Convertir audio' : 'Convertir audios';
}

export function reductionPercent(estimate, original) {
  if (!(estimate > 0) || !(original > 0) || estimate >= original) return '';
  return `−${Math.round((1 - estimate / original) * 100)} %`;
}
