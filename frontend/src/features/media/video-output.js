export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi'];

const NAMES = { mp4: 'MP4', m4v: 'M4V', mov: 'MOV', mkv: 'MKV', webm: 'WebM', avi: 'AVI' };
const CODECS = { webm: ['VP9', 'Opus'], avi: ['H.264', 'MP3'] };

export function videoExtension(name) {
  const match = /\.([^.]+)$/.exec(String(name ?? ''));
  const extension = match ? match[1].toLowerCase() : '';
  return VIDEO_EXTENSIONS.includes(extension) ? extension : null;
}

export function videoFormatName(name) {
  return NAMES[videoExtension(name)] ?? 'MP4';
}

export function videoCodecs(name) {
  const [video, audio] = CODECS[videoExtension(name)] ?? ['H.264', 'AAC'];
  return { video, audio };
}

export function videoCodecLabel(name, withAudio = true) {
  const { video, audio } = videoCodecs(name);
  return withAudio ? `${video}/${audio}` : video;
}

export function videoOutputName(name, suffix) {
  return `${String(name ?? '').replace(/\.[^.]+$/, '')}${suffix}.${videoExtension(name) ?? 'mp4'}`;
}
