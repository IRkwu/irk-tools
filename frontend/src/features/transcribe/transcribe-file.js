const GIB = 1024 ** 3;
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'opus', 'aac'];
const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi'];
const MAX_AUDIO_BYTES = 5 * GIB;
const MAX_VIDEO_BYTES = 75 * GIB;

export const TRANSCRIBE_FORMAT_MESSAGE = 'Usa un audio MP3, WAV, M4A, FLAC, OGG, OPUS o AAC, o un video MP4, MOV, MKV, WebM o AVI.';

function extensionOf(name) {
  const parts = String(name ?? '').split('.');
  return parts.length > 1 ? parts.pop().toLowerCase() : '';
}

export function validateTranscribeFile(file) {
  const extension = extensionOf(file.name);
  if (AUDIO_EXTENSIONS.includes(extension)) return file.size > MAX_AUDIO_BYTES ? 'El archivo supera el límite de 5 GiB.' : '';
  if (VIDEO_EXTENSIONS.includes(extension)) return file.size > MAX_VIDEO_BYTES ? 'El archivo supera el límite de 75 GiB.' : '';
  return TRANSCRIBE_FORMAT_MESSAGE;
}
