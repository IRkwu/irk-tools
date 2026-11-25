import { formatChannels, formatSampleRate } from './media-info.js';

export const AUDIO_FORMATS = [
  { id: 'mp3', name: 'MP3', description: 'Compatible en todas partes', light: 2, fidelity: 2, defaultQuality: 'vbr', qualities: [
    { id: 'vbr', label: 'VBR alta', hint: '≈ 190 kbps', kbps: 190 },
    { id: '320', label: '320 kbps', hint: 'Máxima', kbps: 320 },
    { id: '192', label: '192 kbps', hint: 'Más liviano', kbps: 192 }
  ] },
  { id: 'm4a', name: 'M4A', description: 'Más liviano · Ideal para móviles', light: 3, fidelity: 2, defaultQuality: '192', qualities: [
    { id: '256', label: '256 kbps', hint: 'Máxima', kbps: 256 },
    { id: '192', label: '192 kbps', hint: 'Equilibrada', kbps: 192 },
    { id: '128', label: '128 kbps', hint: 'Más liviano', kbps: 128 }
  ] },
  { id: 'wav', name: 'WAV', description: 'Sin pérdida · Para editar', light: 1, fidelity: 3, defaultQuality: null, qualities: [] }
];

const COPY_FALLBACK_KBPS = 160;
const known = value => Number.isFinite(value) && value > 0;
const findFormat = id => AUDIO_FORMATS.find(format => format.id === id) ?? AUDIO_FORMATS[0];

export const audioQualities = format => findFormat(format).qualities;
export const defaultAudioQuality = format => findFormat(format).defaultQuality;
export const willCopyAudio = (format, codec) => format === 'm4a' && codec === 'aac';

export function estimateAudioBytes(seconds, format, quality, info) {
  if (!known(seconds)) return null;
  const data = info ?? {};
  if (format === 'wav') {
    const rate = known(data.sample_rate) ? data.sample_rate : 44100;
    const channels = known(data.channels) ? data.channels : 2;
    return Math.round(seconds * rate * channels * 2);
  }
  if (willCopyAudio(format, data.audio_codec)) {
    const bitrate = known(data.audio_bitrate) ? data.audio_bitrate : COPY_FALLBACK_KBPS * 1000;
    return Math.round(seconds * bitrate / 8);
  }
  const option = audioQualities(format).find(item => item.id === quality);
  return option ? Math.round(seconds * option.kbps * 1000 / 8) : null;
}

export function audioOutputName(name, format) {
  return `${name.replace(/\.[^.]+$/, '')}.${format}`;
}

export function audioOutputDetail(format, quality, info) {
  const data = info ?? {};
  const spec = findFormat(format);
  const middle = format === 'wav'
    ? ['Sin compresión', '16 bits']
    : willCopyAudio(format, data.audio_codec)
      ? ['Copia directa del AAC original']
      : [audioQualities(format).find(item => item.id === quality)?.label];
  return [`Audio ${spec.name}`, ...middle, formatSampleRate(data.sample_rate), formatChannels(data.channels)].filter(Boolean).join(' · ');
}
