import { fileExtension } from './audio-convert.js';
import { metadataSuffix } from '../../shared/metadata-texts.js';

export const CONVERT_VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi'];

export const CONVERT_VIDEO_FORMATS = [
  { id: 'mp4', name: 'MP4', description: 'Compatible en todas partes', light: 2, fidelity: 2 },
  { id: 'webm', name: 'WebM', description: 'Liviano · Para la web', light: 3, fidelity: 2 },
  { id: 'mov', name: 'MOV', description: 'Para editores de Apple', light: 2, fidelity: 2 },
  { id: 'mkv', name: 'MKV', description: 'Conserva pistas y subtítulos', light: 2, fidelity: 3 }
];

const COPY_RULES = {
  mp4: [['h264', 'hevc'], ['aac', 'mp3']],
  mov: [['h264', 'hevc'], ['aac', 'mp3']],
  webm: [['vp8', 'vp9', 'av1'], ['opus', 'vorbis']]
};
const CODEC_NAMES = { h264: 'H.264', hevc: 'HEVC', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis' };
const ENCODED = { mp4: 'H.264 y AAC', mov: 'H.264 y AAC', mkv: 'H.264 y AAC', webm: 'VP9 y Opus' };
const BITS_PER_PIXEL = { high: 0.1, medium: 0.06 };
const WEBM_FACTOR = 0.7;
const STANDARD_SIZES = new Set(['3840x2160', '2560x1440', '1920x1080', '1280x720', '854x480', '640x360']);
const codecLabel = codec => CODEC_NAMES[codec] ?? String(codec).toUpperCase();
const findFormat = id => CONVERT_VIDEO_FORMATS.find(format => format.id === id) ?? CONVERT_VIDEO_FORMATS[0];

export function validateVideoFile(file, maxBytes) {
  if (!CONVERT_VIDEO_EXTENSIONS.includes(fileExtension(file.name))) return 'Usa un video MP4, MOV, MKV, WebM o AVI.';
  return file.size > maxBytes ? 'El archivo supera el límite de 75 GiB.' : '';
}

export function collectConvertVideoOptions(form) {
  if (form.elements.format.value === 'same') return { format: 'same', quality: 'copy', strip_metadata: true };
  return { format: form.elements.format.value, quality: form.elements.quality.value, strip_metadata: form.elements.strip_metadata?.checked ?? true };
}

export function copyState(format, info) {
  const video = info?.video_codec;
  if (!video) return 'unknown';
  if (format === 'mkv') return 'yes';
  const [videos, audios] = COPY_RULES[format];
  const audioCodecs = info.audio_codecs ?? [];
  return videos.includes(video) && audioCodecs.every(codec => audios.includes(codec)) ? 'yes' : 'no';
}

export function effectiveQuality(chosen, state) {
  return chosen === 'copy' && state === 'no' ? 'high' : chosen;
}

function codecSummary(info) {
  const video = codecLabel(info.video_codec);
  const audios = [...new Set(info.audio_codecs ?? [])].map(codecLabel);
  return audios.length ? `${video} y ${audios.join(', ')}` : video;
}

export function copyNoteText(info) {
  return { strong: `El video ya es ${codecSummary(info)}.`, rest: ' Solo se cambia el contenedor: rápido y sin pérdida.' };
}

export function estimateVideoBytes({ size, duration, width, height, fps }, format, quality) {
  if (quality === 'copy') return size > 0 ? size : null;
  if (!(duration > 0 && width > 0 && height > 0 && fps > 0)) return null;
  const factor = format === 'webm' ? WEBM_FACTOR : 1;
  const video = width * height * fps * BITS_PER_PIXEL[quality] * duration / 8 * factor;
  const audio = (format === 'webm' ? 128 : 192) * 1000 / 8 * duration;
  return Math.round(video + audio);
}

export function resolutionLabel(width, height) {
  if (!(width > 0 && height > 0)) return '—';
  return STANDARD_SIZES.has(`${width}x${height}`) ? `${height}p` : `${width} × ${height}`;
}

export function videoOutputName(name, format) {
  return name ? `${name.replace(/\.[^.]+$/, '')}.${format}` : 'Archivo de salida';
}

export function videoOutputDetail(format, quality, state, info, strip = true) {
  const spec = findFormat(format);
  const data = info ?? {};
  const codecs = quality === 'copy'
    ? state === 'yes' ? `Copia directa de ${codecSummary(data)}` : 'Sin recodificar si el video lo permite'
    : `${ENCODED[spec.id]} · Calidad ${quality === 'medium' ? 'media' : 'alta'}`;
  const resolution = resolutionLabel(data.width, data.height);
  return [spec.name, codecs, resolution === '—' ? '' : resolution, metadataSuffix(strip)].filter(Boolean).join(' · ');
}
