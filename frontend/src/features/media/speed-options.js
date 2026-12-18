import { videoCodecLabel, videoExtension, videoFormatName } from './video-output.js';

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const SPEED_PRESETS = [0.25, 0.5, 0.75, 1.5, 2, 4];
export const SLIDER_STEPS = 1000;
export const AUDIO_BPS = 128000;
export const NO_AUDIO_NOTE = 'Este video no tiene audio.';
export const PITCH_NOTE = 'A esta velocidad la voz puede sonar metálica. Sigue siendo entendible, pero se nota el ajuste.';
export const RANGE_MESSAGE = 'Usa una velocidad entre 0,25× y 4×.';
export const SAME_SPEED_MESSAGE = 'Elige una velocidad distinta de 1×.';
export const AUDIO_EMPTY_DETAIL = 'Mismo formato que el original · El resultado listo se mostrará en el panel lateral.';
export const AUDIO_EXTENSION_MESSAGE = 'Usa un archivo MP3, WAV, M4A, FLAC, OGG, OPUS o AAC.';

const AUDIO_TEXT = { keep: 'audio con tono original', follow: 'audio con tono cambiado', none: 'sin audio' };
const PREVIEW_TEXT = { keep: 'con el tono original', follow: 'con el tono cambiado', none: 'sin sonido' };
const AUDIO_FORMATS = {
  mp3: { label: 'Audio MP3 VBR', bps: 190000 },
  m4a: { label: 'Audio M4A AAC 192 kbps', bps: 192000 },
  aac: { label: 'Audio AAC 192 kbps', bps: 192000 },
  ogg: { label: 'Audio OGG Opus 160 kbps', bps: 160000 },
  opus: { label: 'Audio Opus 160 kbps', bps: 160000 },
  flac: { label: 'Audio FLAC sin pérdida', bps: null },
  wav: { label: 'Audio WAV PCM 16 bits', bps: null }
};
const TONE_TEXT = { keep: 'tono original', follow: 'tono cambiado' };
const known = value => Number.isFinite(value) && value > 0;
const round2 = value => Math.round(value * 100) / 100;

export function parseSpeed(text) {
  const raw = String(text ?? '').trim();
  const number = Number(raw.replace(',', '.'));
  return raw && Number.isFinite(number) ? round2(number) : null;
}

export function formatSpeed(value) {
  return String(round2(value)).replace('.', ',');
}

export function sliderToSpeed(position) {
  const raw = MIN_SPEED * (MAX_SPEED / MIN_SPEED) ** (position / SLIDER_STEPS);
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(raw * 20) / 20));
}

export function speedToSlider(value) {
  const ratio = Math.log(value / MIN_SPEED) / Math.log(MAX_SPEED / MIN_SPEED);
  return Math.round(Math.min(1, Math.max(0, ratio)) * SLIDER_STEPS);
}

export function speedWord(value) {
  if (value === 1) return 'velocidad normal';
  if (value === 2) return 'el doble de rápido';
  if (value === 0.5) return 'la mitad de rápido';
  return value > 1 ? `${formatSpeed(value)} veces más rápido` : `${formatSpeed(1 / value)} veces más lento`;
}

export function speedProblem(speed) {
  if (speed === null || speed < MIN_SPEED || speed > MAX_SPEED) return { tone: 'error', message: RANGE_MESSAGE };
  if (speed === 1) return { tone: 'info', message: SAME_SPEED_MESSAGE };
  return null;
}

export const isSpeedText = text => speedProblem(parseSpeed(text))?.tone !== 'error';

export function hasAudio(info) {
  return info?.audio_codec !== null;
}

export function effectiveAudio(info, audio) {
  return hasAudio(info) ? audio : 'none';
}

export function audioNote(speed, audio, withAudio = true) {
  if (!withAudio) return NO_AUDIO_NOTE;
  return audio === 'keep' && speed !== null && (speed < 0.5 || speed > 2) ? PITCH_NOTE : '';
}

export function previewHint(speed, audio) {
  return `La vista previa se reproduce a ${formatSpeed(speed)}× ${PREVIEW_TEXT[audio]}.`;
}

export function speedOutputName(name, speed, extension = videoExtension(name) ?? 'mp4') {
  return `${name.replace(/\.[^.]+$/, '')}-${round2(speed)}x.${extension}`;
}

export function speedOutputDetail(info, options, name) {
  const audio = effectiveAudio(info, options.audio);
  return [`Video ${videoFormatName(name)} ${videoCodecLabel(name, audio !== 'none')}`, `${formatSpeed(options.speed)}×`, AUDIO_TEXT[audio]].join(' · ');
}

export function estimateSpeedBytes(info, sizeBytes, options) {
  if (!known(info?.duration) || !known(sizeBytes) || !known(options.speed)) return null;
  const sourceAudioBps = !hasAudio(info) ? 0 : known(info.audio_bitrate) ? info.audio_bitrate : AUDIO_BPS;
  const videoBytes = Math.max(0, sizeBytes - sourceAudioBps * info.duration / 8);
  const audioBytes = effectiveAudio(info, options.audio) === 'none' ? 0 : AUDIO_BPS * info.duration / options.speed / 8;
  return Math.round(videoBytes / options.speed + audioBytes);
}

export function collectSpeedOptions(form, info = null) {
  const speed = parseSpeed(form.elements.speed.value);
  const problem = speedProblem(speed);
  if (problem) throw new Error(problem.message);
  return { speed, audio: effectiveAudio(info, form.elements.audio.value) };
}

export function audioExtension(name) {
  const match = /\.([^.]+)$/.exec(String(name ?? ''));
  const extension = match ? match[1].toLowerCase() : '';
  return Object.hasOwn(AUDIO_FORMATS, extension) ? extension : null;
}

export function audioFormatLabel(name) {
  return AUDIO_FORMATS[audioExtension(name)]?.label ?? 'Audio';
}

export function estimateTrimAudioBytes(name, sizeBytes, duration, seconds) {
  const format = AUDIO_FORMATS[audioExtension(name)];
  if (!format || !known(seconds)) return null;
  if (format.bps === null) return known(sizeBytes) && known(duration) ? Math.round(sizeBytes * seconds / duration) : null;
  return Math.round(seconds * format.bps / 8);
}

export function audioSpeedOutputName(name, speed) {
  return speedOutputName(name, speed, audioExtension(name) ?? 'mp3');
}

export function audioSpeedOutputDetail(name, options) {
  const format = AUDIO_FORMATS[audioExtension(name)];
  return [format?.label ?? 'Audio', `${formatSpeed(options.speed)}×`, TONE_TEXT[options.audio] ?? TONE_TEXT.keep].join(' · ');
}

export function estimateAudioSpeedBytes(name, info, sizeBytes, speed) {
  const format = AUDIO_FORMATS[audioExtension(name)];
  if (!format || !known(speed)) return null;
  if (format.bps === null) return known(sizeBytes) ? Math.round(sizeBytes / speed) : null;
  return known(info?.duration) ? Math.round(format.bps * info.duration / speed / 8) : null;
}

export function collectSpeedAudioOptions(form) {
  const speed = parseSpeed(form.elements.speed.value);
  const problem = speedProblem(speed);
  if (problem) throw new Error(problem.message);
  return { speed, audio: form.elements.audio.value === 'follow' ? 'follow' : 'keep' };
}
