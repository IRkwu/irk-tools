import { fetchLocalWaveform } from './api.js';

const MAX_BROWSER_DECODE_BYTES = 64 * 1024 ** 2;
const WAVEFORM_BUCKETS = 1200;
const DECODE_SAMPLE_RATE = 8000;

export function abortError() {
  return new DOMException('Carga detenida.', 'AbortError');
}

export function peaksFromSamples(samples, buckets) {
  const size = Math.max(1, Math.ceil(samples.length / buckets));
  const values = [];
  for (let index = 0; index < samples.length; index += size) {
    let peak = 0;
    const last = Math.min(samples.length, index + size);
    for (let position = index; position < last; position += 1) peak = Math.max(peak, Math.abs(samples[position]));
    values.push(peak);
  }
  const highest = Math.max(0, ...values);
  return highest === 0 ? values : values.map(value => Math.round(value / highest * 1000) / 1000);
}

export async function loadPeaks(tool, entry, signal) {
  if (entry.localToken) {
    const { peaks } = await fetchLocalWaveform(tool, entry.localToken, signal);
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
