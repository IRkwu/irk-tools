import { APIError } from './api.js';

export const RETRY_DELAYS_MS = [1000, 3000, 10000, 30000];

function abortError() {
  return new DOMException('Subida cancelada.', 'AbortError');
}

export function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(abortError());
    }, { once: true });
  });
}

function retryable(error) {
  if (error?.name === 'AbortError') return false;
  const status = error?.status ?? 0;
  return status === 0 || status === 409 || (status >= 500 && status !== 507);
}

function confirmedPosition(status, size, fallback) {
  const value = status?.received;
  return Number.isFinite(value) && value >= 0 && value <= size ? value : fallback;
}

export async function uploadInChunks({ file, tool, api, resume = null, onToken = () => {}, onProgress = () => {}, signal, delays = RETRY_DELAYS_MS, sleep = wait }) {
  let token = resume?.token;
  let chunkSize = resume?.chunkSize;
  let received = 0;
  if (token) {
    received = confirmedPosition(await api.fetchUploadStatus(token, signal), file.size, 0);
  } else {
    const created = await api.createUpload(tool, file, signal);
    token = created.token;
    chunkSize = created.chunk_size;
    if (!Number.isInteger(chunkSize) || chunkSize <= 0) throw new APIError('El servidor no devolvió un tamaño de parte válido.', 0);
    onToken({ token, chunkSize });
  }
  let failures = 0;
  onProgress(received, file.size);
  while (received < file.size) {
    try {
      const status = await api.sendUploadChunk(token, received, file.slice(received, received + chunkSize), signal);
      if (!Number.isFinite(status?.received) || status.received <= received || status.received > file.size) {
        throw new APIError('El servidor no confirmó la parte.', 0);
      }
      received = status.received;
      failures = 0;
      onProgress(received, file.size);
    } catch (error) {
      if (!retryable(error) || failures >= delays.length) throw error;
      await sleep(delays[failures], signal);
      failures += 1;
      try {
        received = confirmedPosition(await api.fetchUploadStatus(token, signal), file.size, received);
      } catch (statusError) {
        if (!retryable(statusError)) throw statusError;
      }
    }
  }
  return token;
}
