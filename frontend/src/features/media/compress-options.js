import { formatFps, formatResolution } from './media-info.js';
import { videoCodecLabel, videoCodecs, videoOutputName } from './video-output.js';

export const MIB = 1024 ** 2;
export const AUDIO_BPS = 128000;
export const SIZE_PRESETS_MIB = [10, 25, 50, 100, 200, 500];

const MIN_VIDEO_BPS = 100000;
const CONTAINER_MARGIN = 0.97;
const REFERENCE_PIXELS = 1920 * 1080;
const RESOLUTION_HINTS = { 1080: 'Full HD', 720: 'HD', 480: 'SD', 360: 'Mínima' };
const RECOMMENDED_BPS = [[1080, 2500000], [720, 1200000], [480, 600000], [0, 350000]];
const QUALITY_FACTORS = { high: 0.8, medium: 0.55, low: 0.35 };
const GIB_UNIT_FROM_MIB = 10240;
const MIN_TARGET_SHARE = 0.1;
const MAX_TARGET_SHARE = 0.9;
const SIZE_SERIES = [1, 1.5, 2, 3, 5, 7];
const MAX_SIZE_PRESETS = 6;
const SERIES_VALUES = [-1, 0, 1, 2, 3, 4, 5].flatMap(exponent => SIZE_SERIES.map(base => Number((base * 10 ** exponent).toFixed(1))));
export const SLIDER_STEPS = 1000;

export const COMPRESS_QUALITIES = [
  { id: 'high', name: 'Alta', description: 'Casi sin pérdida visible', light: 1, fidelity: 3, mbps: 5 },
  { id: 'medium', name: 'Media', tag: 'Recomendada', description: 'Equilibrio entre peso y calidad', light: 2, fidelity: 2, mbps: 3 },
  { id: 'low', name: 'Baja', description: 'Lo más liviano · Para compartir', light: 3, fidelity: 1, mbps: 1.8 }
];

export const MODE_NOTES = {
  quality: 'Mantiene una calidad constante. El peso final depende del contenido del video.',
  size: 'Ajusta la tasa de bits para acercarse al tamaño pedido. Hace dos pasadas, así que tarda más.'
};

const known = value => Number.isFinite(value) && value > 0;
const even = value => Math.round(value / 2) * 2;
const shortSide = info => known(info?.width) && known(info?.height) ? Math.min(info.width, info.height) : null;
const recommendedBps = side => RECOMMENDED_BPS.find(([minimum]) => side >= minimum)[1];

export function parseTargetMib(value) {
  const number = Number(String(value ?? '').trim().replace(',', '.'));
  return String(value ?? '').trim() && Number.isFinite(number) && number > 0 ? number : null;
}

export function sanitizeTarget(text) {
  let hasSeparator = false;
  let result = '';
  for (const character of String(text)) {
    if (/\d/.test(character)) result += character;
    else if ((character === ',' || character === '.') && !hasSeparator) {
      result += ',';
      hasSeparator = true;
    }
  }
  return result;
}

export function addsSecondSeparator(value, from, to, data) {
  return /[.,]/.test(data ?? '') && /[.,]/.test(value.slice(0, from) + value.slice(to));
}

export function formatTarget(value) {
  return String(value).replace('.', ',');
}

export function targetUnit(sizeBytes) {
  return known(sizeBytes) && sizeBytes >= GIB_UNIT_FROM_MIB * MIB ? { label: 'GiB', mib: 1024 } : { label: 'MiB', mib: 1 };
}

function targetStep(value, unit) {
  if (unit.mib === 1024) return value < 10 ? 0.1 : 0.5;
  return value < 100 ? 1 : value < 1000 ? 5 : 10;
}

function roundToStep(value, unit, direction) {
  const step = targetStep(value, unit);
  return Number((Math[direction](Number((value / step).toFixed(6))) * step).toFixed(1));
}

export function resolutionChoices(info, options = null) {
  const short = shortSide(info);
  const lower = ['1080', '720', '480', '360'].filter(id => short === null || Number(id) < short);
  const choices = [
    { id: 'original', label: 'Original', hint: short ? `${short}p` : 'Sin cambio' },
    ...lower.map(id => ({ id, label: `${id}p`, hint: RESOLUTION_HINTS[id] }))
  ];
  if (options?.mode !== 'size') return choices;
  const auto = autoResolution(info, options);
  const hint = auto === 'original' ? choices[0].hint : `${auto}p`;
  return [{ id: 'auto', label: 'Automática', hint }, ...choices];
}

export function fpsChoices(info) {
  const fps = info?.fps;
  const lower = ['30', '24'].filter(id => !known(fps) || Number(id) < fps);
  return [
    { id: 'original', label: 'Original', hint: known(fps) ? formatFps(fps) : 'Sin cambio' },
    ...lower.map(id => ({ id, label: id, hint: 'fps' }))
  ];
}

export function outputDimensions(info, resolution) {
  const short = shortSide(info);
  if (short === null) return null;
  const target = resolution === 'original' ? short : Math.min(short, Number(resolution));
  if (target === short) return { width: info.width, height: info.height };
  const ratio = target / short;
  return info.width >= info.height
    ? { width: even(info.width * ratio), height: target }
    : { width: target, height: even(info.height * ratio) };
}

export function outputFps(info, fps) {
  if (fps === 'original') return known(info?.fps) ? info.fps : null;
  return known(info?.fps) ? Math.min(info.fps, Number(fps)) : Number(fps);
}

export function keepsAudio(info, options) {
  return !options.remove_audio && info?.audio_codec !== null;
}

const audioBps = (info, options) => keepsAudio(info, options) ? AUDIO_BPS : 0;

export function targetRange(info, sizeBytes, options) {
  if (!known(sizeBytes)) return null;
  const unit = targetUnit(sizeBytes);
  const unitBytes = unit.mib * MIB;
  const duration = known(info?.duration) ? info.duration : 0;
  const floorBytes = (MIN_VIDEO_BPS + audioBps(info, options)) * duration / 8 / CONTAINER_MARGIN;
  const min = roundToStep(Math.max(sizeBytes * MIN_TARGET_SHARE, floorBytes) / unitBytes, unit, 'ceil');
  const max = roundToStep(sizeBytes * MAX_TARGET_SHARE / unitBytes, unit, 'floor');
  return { unit, min, max, usable: min < max };
}

export function sizePresets(range) {
  if (!range) return SIZE_PRESETS_MIB;
  if (!range.usable) return [];
  return SERIES_VALUES.filter(value => value >= range.min && value <= range.max).slice(-MAX_SIZE_PRESETS);
}

export function defaultTarget(range, sizeBytes) {
  const half = sizeBytes / 2 / (range.unit.mib * MIB);
  if (!range.usable) return roundToStep(half, range.unit, 'floor');
  return SERIES_VALUES.filter(value => value >= range.min && value <= half).at(-1) ?? range.min;
}

export function sliderToTarget(position, range) {
  const raw = range.min * (range.max / range.min) ** (position / SLIDER_STEPS);
  return Math.min(range.max, Math.max(range.min, roundToStep(raw, range.unit, 'round')));
}

export function targetToSlider(value, range) {
  const ratio = Math.log(value / range.min) / Math.log(range.max / range.min);
  return Math.round(Math.min(1, Math.max(0, ratio)) * SLIDER_STEPS);
}

export function autoResolution(info, options) {
  const short = shortSide(info);
  const target = parseTargetMib(options.target_mib);
  if (short === null || !known(info?.duration) || !target) return 'original';
  const videoBps = target * MIB * 8 * CONTAINER_MARGIN / info.duration - audioBps(info, options);
  const ids = resolutionChoices(info).map(choice => choice.id);
  const side = id => id === 'original' ? short : Number(id);
  return ids.find(id => videoBps >= recommendedBps(side(id))) ?? ids.at(-1);
}

export function resolveCompressOptions(info, options) {
  return options.resolution === 'auto' ? { ...options, resolution: autoResolution(info, options) } : options;
}

export function estimateCompressBytes(info, sizeBytes, options) {
  if (options.mode === 'size') {
    const target = parseTargetMib(options.target_mib);
    if (!target || (known(sizeBytes) && target * MIB >= sizeBytes)) return null;
    return Math.round(target * MIB);
  }
  if (!known(info?.duration) || !known(sizeBytes)) return null;
  const quality = COMPRESS_QUALITIES.find(item => item.id === options.quality) ?? COMPRESS_QUALITIES[1];
  const dims = outputDimensions(info, options.resolution);
  const fallbackShort = options.resolution === 'original' ? 1080 : Number(options.resolution);
  const pixels = dims ? dims.width * dims.height : fallbackShort * fallbackShort * 16 / 9;
  const fps = outputFps(info, options.fps) ?? 30;
  const referenceBps = quality.mbps * 1e6 * (pixels / REFERENCE_PIXELS) * Math.pow(fps / 30, 0.6);
  const sourceBps = sizeBytes * 8 / info.duration - (info.audio_codec !== null ? AUDIO_BPS : 0);
  const canScale = sourceBps > 0 && dims && known(info.width) && known(info.height);
  const fpsRatio = known(info.fps) ? fps / info.fps : 1;
  const sourceBased = canScale
    ? sourceBps * (pixels / (info.width * info.height)) * Math.pow(fpsRatio, 0.6) * QUALITY_FACTORS[quality.id]
    : Infinity;
  const videoBps = Math.min(referenceBps, sourceBased);
  return Math.min(Math.round((videoBps + audioBps(info, options)) * info.duration / 8), sizeBytes);
}

export function compressProblem(info, sizeBytes, options) {
  if (options.mode !== 'size') return null;
  const target = parseTargetMib(options.target_mib);
  if (!target) return { tone: 'error', message: 'Escribe un tamaño objetivo mayor que 0.' };
  if (known(sizeBytes) && target * MIB >= sizeBytes) {
    return { tone: 'error', message: 'El tamaño objetivo debe ser menor que el original.' };
  }
  if (!known(info?.duration)) return null;
  const videoBps = target * MIB * 8 * CONTAINER_MARGIN / info.duration - audioBps(info, options);
  if (videoBps < MIN_VIDEO_BPS) {
    return { tone: 'error', message: 'El tamaño objetivo es demasiado chico para la duración del video.' };
  }
  if (options.resolution === 'auto') return null;
  const dims = outputDimensions(info, options.resolution);
  if (!dims) return null;
  const short = Math.min(dims.width, dims.height);
  const [, recommended] = RECOMMENDED_BPS.find(([minimum]) => short >= minimum);
  return videoBps < recommended
    ? { tone: 'info', message: `A ${short}p se verá pixelado. Prueba una resolución menor.` }
    : null;
}

export function compressOutputName(name) {
  return videoOutputName(name, '-comprimido');
}

export function compressOutputDetail(info, options, name) {
  const audio = keepsAudio(info, options);
  const dims = outputDimensions(info, options.resolution);
  const fps = outputFps(info, options.fps);
  return [
    videoCodecLabel(name, audio),
    dims && formatResolution(dims.width, dims.height),
    fps && formatFps(fps),
    audio ? `${videoCodecs(name).audio} 128 kbps` : 'Sin audio'
  ].filter(Boolean).join(' · ');
}

export function reductionLabel(estimate, sizeBytes) {
  if (!known(estimate) || !known(sizeBytes) || estimate >= sizeBytes) return '';
  return `−${Math.max(0, Math.round((1 - estimate / sizeBytes) * 100))} %`;
}

export function collectCompressOptions(form, info = null) {
  const { elements } = form;
  const options = {
    mode: elements.mode.value,
    quality: elements.quality.value,
    resolution: elements.resolution?.value || 'original',
    fps: elements.fps?.value || 'original',
    remove_audio: Boolean(elements.remove_audio.checked)
  };
  if (options.mode !== 'size') return options;
  const target = parseTargetMib(elements.target_mib.value);
  if (!target) throw new Error('Escribe un tamaño objetivo mayor que 0.');
  const unitMib = Number(elements.target_mib.dataset?.unitMib || 1);
  return resolveCompressOptions(info, { ...options, target_mib: target * unitMib });
}
