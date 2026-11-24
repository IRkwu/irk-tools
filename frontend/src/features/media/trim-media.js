import { fetchLocalWaveform } from '../../shared/api.js';
import { peaksFromSamples } from './trim-logic.js';

const MAX_BROWSER_DECODE_BYTES = 64 * 1024 ** 2;
const WAVEFORM_BUCKETS = 1200;
const DECODE_SAMPLE_RATE = 8000;
const FRAME_WIDTH = 160;
const FRAME_HEIGHT = 90;

function abortError() {
  return new DOMException('Carga detenida.', 'AbortError');
}

function waitFor(element, eventName, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const finish = callback => value => {
      element.removeEventListener(eventName, done);
      element.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      callback(value);
    };
    const done = finish(resolve);
    const failed = finish(() => reject(new Error('No se pudo leer el video.')));
    const aborted = finish(() => reject(abortError()));
    element.addEventListener(eventName, done);
    element.addEventListener('error', failed);
    signal.addEventListener('abort', aborted);
  });
}

export async function loadPeaks(entry, signal) {
  if (entry.localToken) {
    const { peaks } = await fetchLocalWaveform(entry.localToken, signal);
    return Array.isArray(peaks) ? peaks : null;
  }
  if (entry.file.size > MAX_BROWSER_DECODE_BYTES) return null;
  const buffer = await entry.file.arrayBuffer();
  if (signal.aborted) throw abortError();
  const context = new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
  const decoded = await context.decodeAudioData(buffer);
  if (signal.aborted) throw abortError();
  return peaksFromSamples(decoded.getChannelData(0), WAVEFORM_BUCKETS);
}

export async function captureFrames(url, count, signal, onFrame) {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  try {
    const metadata = waitFor(video, 'loadedmetadata', signal);
    video.src = url;
    await metadata;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) throw new Error('El video no tiene imagen.');
    for (let index = 0; index < count; index += 1) {
      const seeked = waitFor(video, 'seeked', signal);
      video.currentTime = (index + 0.5) / count * video.duration;
      await seeked;
      const frame = document.createElement('canvas');
      frame.width = FRAME_WIDTH;
      frame.height = FRAME_HEIGHT;
      const context = frame.getContext('2d');
      const scale = Math.max(FRAME_WIDTH / video.videoWidth, FRAME_HEIGHT / video.videoHeight);
      const width = video.videoWidth * scale;
      const height = video.videoHeight * scale;
      context.drawImage(video, (FRAME_WIDTH - width) / 2, (FRAME_HEIGHT - height) / 2, width, height);
      onFrame(index, frame);
    }
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
