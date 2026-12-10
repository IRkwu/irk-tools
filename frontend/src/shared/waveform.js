import { fetchLocalWaveform } from './api.js';

export function abortError() {
  return new DOMException('Carga detenida.', 'AbortError');
}

export async function loadPeaks(tool, entry, signal) {
  if (!entry.localToken) return null;
  const { peaks } = await fetchLocalWaveform(tool, entry.localToken, signal);
  return Array.isArray(peaks) ? peaks : null;
}
