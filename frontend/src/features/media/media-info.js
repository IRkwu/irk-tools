const MP3_KBPS = { vbr: 190, 320: 320, 192: 192 };

const known = value => Number.isFinite(value) && value > 0;
const decimal = value => String(Number(value.toFixed(2))).replace('.', ',');
const joinParts = parts => parts.filter(Boolean).join(' · ');

export function formatSampleRate(hertz) {
  return known(hertz) ? `${decimal(hertz / 1000)} kHz` : '';
}

export function formatChannels(count) {
  if (!known(count)) return '';
  if (count === 1) return 'Mono';
  if (count === 2) return 'Estéreo';
  return `${count} canales`;
}

export function formatFps(fps) {
  return known(fps) ? `${decimal(fps)} fps` : '';
}

export function formatResolution(width, height) {
  return known(width) && known(height) ? `${width} × ${height}` : '';
}

export function estimateMp3Bytes(seconds, quality) {
  const kbps = MP3_KBPS[quality];
  return known(seconds) && kbps ? Math.round(seconds * kbps * 1000 / 8) : null;
}

export function estimateTrimVideoBytes(size, duration, outputSeconds) {
  return known(size) && known(duration) && known(outputSeconds)
    ? Math.round(size * outputSeconds / duration)
    : null;
}

export function audioOutputDetail(qualityLabel, info) {
  const data = info ?? {};
  return joinParts(['Audio MP3', qualityLabel, formatSampleRate(data.sample_rate), formatChannels(data.channels)]);
}

export function trimAudioOutputDetail(info) {
  const data = info ?? {};
  return joinParts(['Audio MP3 VBR', formatSampleRate(data.sample_rate), formatChannels(data.channels)]);
}

export function videoOutputDetail(info) {
  const data = info ?? {};
  const channels = formatChannels(data.channels);
  return joinParts([
    'H.264/AAC',
    formatResolution(data.width, data.height),
    formatFps(data.fps),
    channels && `AAC ${channels.toLowerCase()}`
  ]);
}

export function mp3OutputName(name) {
  return `${name.replace(/\.[^.]+$/, '')}.mp3`;
}
