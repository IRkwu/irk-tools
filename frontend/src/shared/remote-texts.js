const VIDEO_HINT = 'Hasta 75 GiB · Se sube por la red: un video grande puede tardar.';

export const REMOTE_HINTS = {
  audio: VIDEO_HINT,
  trim: VIDEO_HINT,
  compress: VIDEO_HINT,
  speed: VIDEO_HINT,
  speed_audio: 'Hasta 5 GiB · Se sube por la red.',
  trim_audio: 'Hasta 5 GiB · Se sube por la red.',
  transcribe: 'Audios hasta 5 GiB · Videos hasta 75 GiB · Se sube por la red.',
  convert_video: 'Hasta 75 GiB · Se sube por la red: un video grande puede tardar.'
};

export const UPLOAD_WAIT_MESSAGE = 'Espera a que termine la subida.';

export function hintId(tool) {
  return `${tool.replace('_', '-')}-file-hint`;
}

export function uploadMeta(upload, formatBytes) {
  if (upload.state === 'failed') return 'No se pudo subir';
  const percent = upload.size ? Math.floor(upload.received / upload.size * 100) : 0;
  return `Subiendo ${percent} % · ${formatBytes(upload.received)} de ${formatBytes(upload.size)}`;
}
