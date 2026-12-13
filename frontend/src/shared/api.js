const FALLBACK_MESSAGES = {
  400: 'La solicitud no es válida. Revisa los datos e inténtalo de nuevo.',
  404: 'El trabajo ya no está disponible. Puedes volver a procesar los archivos.',
  409: 'Ya hay otro archivo en procesamiento. Espera a que termine antes de iniciar otro.',
  413: 'El archivo supera el tamaño permitido.',
  422: 'Revisa los archivos y las opciones seleccionadas.',
  503: 'Falta una herramienta necesaria en este equipo. Revisa FFmpeg y FFprobe.'
};

export class APIError extends Error {
  constructor(message, status = 0, code = null) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.code = code;
  }
}

function readableDetail(value) {
  if (typeof value === 'string' && value.trim()) return value;
  if (Array.isArray(value)) {
    const messages = value.map(item => {
      if (typeof item === 'string') return item;
      if (!item || typeof item !== 'object') return '';
      if (typeof item.msg === 'string') return item.msg;
      if (typeof item.message === 'string') return item.message;
      return '';
    }).filter(Boolean);
    if (messages.length) return messages.join(' ');
  }
  if (value && typeof value === 'object') {
    if (typeof value.msg === 'string') return value.msg;
    if (typeof value.message === 'string') return value.message;
  }
  return '';
}

export function messageFromResponse(data, status) {
  const detail = data && typeof data === 'object'
    ? (data.detail ?? data.message)
    : undefined;
  return readableDetail(detail) || FALLBACK_MESSAGES[status] ||
    `No se pudo completar la solicitud (HTTP ${status}).`;
}

async function readJSON(response) {
  try {
    const data = await response.json();
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export async function requestJSON(url, init, signal) {
  let response;
  try {
    response = await fetch(url, { ...init, signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new APIError('No se pudo conectar con la herramienta local. Revisa que siga en ejecución e inténtalo otra vez.');
  }
  const data = await readJSON(response);
  if (!response.ok) throw new APIError(messageFromResponse(data, response.status), response.status);
  return data;
}

export async function submitJob(tool, files, options) {
  const body = new FormData();
  body.set('tool', tool);
  body.set('options', JSON.stringify(options));
  files.forEach(file => body.append('files', file, file.name));
  const data = await requestJSON('/api/jobs', { method: 'POST', body });
  if (typeof data.id !== 'string' || !data.id) {
    throw new APIError('El servidor no devolvió el identificador del trabajo. Puedes intentarlo de nuevo.');
  }
  return data;
}

export function pickLocalFile(tool) {
  return requestJSON('/api/local-files/pick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool })
  });
}

export function localPreviewUrl(tool, token) {
  return `/api/local-files/${encodeURIComponent(tool)}/${encodeURIComponent(token)}/preview`;
}

export function fetchLocalWaveform(tool, token, signal) {
  return requestJSON(`/api/local-files/${encodeURIComponent(tool)}/${encodeURIComponent(token)}/waveform`, { method: 'GET' }, signal);
}

export function fetchTranscribeHardware(signal) {
  return requestJSON('/api/transcribe/hardware', { method: 'GET' }, signal);
}

export function fetchLocalInfo(tool, token, signal) {
  return requestJSON(`/api/local-files/${encodeURIComponent(tool)}/${encodeURIComponent(token)}/info`, { method: 'GET' }, signal);
}

export async function submitLocalJob(tool, token, options) {
  const data = await requestJSON('/api/jobs/local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, token, options })
  });
  if (typeof data.id !== 'string' || !data.id) {
    throw new APIError('El servidor no devolvió el identificador del trabajo. Puedes intentarlo de nuevo.');
  }
  return data;
}

export async function fetchActiveJob() {
  const data = await requestJSON('/api/jobs/active', { method: 'GET' });
  return data.job ?? null;
}

export function fetchJob(id) {
  return requestJSON(`/api/jobs/${encodeURIComponent(id)}`, { method: 'GET' });
}

export function fetchTranscript(id, after, signal) {
  return requestJSON(`/api/jobs/${encodeURIComponent(id)}/transcript?after=${after}`, { method: 'GET' }, signal);
}

export function cancelJob(id) {
  return requestJSON(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

export function delay(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Consulta detenida.', 'AbortError'));
      return;
    }
    const timer = setTimeout(done, milliseconds);
    function done() {
      signal?.removeEventListener('abort', abort);
      resolve();
    }
    function abort() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new DOMException('Consulta detenida.', 'AbortError'));
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function waitForJob(id, onUpdate = () => {}, signal) {
  while (true) {
    const data = await requestJSON(`/api/jobs/${encodeURIComponent(id)}`, { method: 'GET' }, signal);
    await onUpdate(data);
    if (data.status === 'completed') return data;
    if (data.status === 'failed') {
      throw new APIError(readableDetail(data.message) || 'El procesamiento falló. Revisa el archivo e inténtalo de nuevo.', 0, data.error_code ?? null);
    }
    if (data.status !== 'processing') throw new APIError('El servidor devolvió un estado de trabajo desconocido.');
    await delay(750, signal);
  }
}

export function createUpload(tool, file, signal) {
  return requestJSON('/api/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, name: file.name, size: file.size })
  }, signal);
}

export function sendUploadChunk(token, offset, blob, signal) {
  return requestJSON(`/api/uploads/${encodeURIComponent(token)}?offset=${offset}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: blob
  }, signal);
}

export function fetchUploadStatus(token, signal) {
  return requestJSON(`/api/uploads/${encodeURIComponent(token)}`, { method: 'GET' }, signal);
}

export function deleteUpload(token) {
  return requestJSON(`/api/uploads/${encodeURIComponent(token)}`, { method: 'DELETE' });
}
