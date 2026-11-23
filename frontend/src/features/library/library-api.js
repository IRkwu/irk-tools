import { requestJSON } from '../../shared/api.js';

const BASE = '/api/library';
const encoded = encodeURIComponent;

function sendJSON(url, method, body) {
  return requestJSON(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

export const fetchLibrary = () => requestJSON(BASE, { method: 'GET' });
export const createCatalog = (name, icon) => sendJSON(`${BASE}/catalogs`, 'POST', { name, icon });
export const updateCatalog = (id, changes) => sendJSON(`${BASE}/catalogs/${encoded(id)}`, 'PATCH', changes);
export const deleteCatalog = id => requestJSON(`${BASE}/catalogs/${encoded(id)}`, { method: 'DELETE' });

export function listTranscripts(catalog, query) {
  const parameters = new URLSearchParams({ catalog, q: query });
  return requestJSON(`${BASE}/transcripts?${parameters}`, { method: 'GET' });
}

export const fetchTranscript = id => requestJSON(`${BASE}/transcripts/${encoded(id)}`, { method: 'GET' });
export const saveTranscript = (jobId, catalogId) => sendJSON(`${BASE}/transcripts`, 'POST', { job_id: jobId, catalog_id: catalogId });
export const updateTranscript = (id, changes) => sendJSON(`${BASE}/transcripts/${encoded(id)}`, 'PATCH', changes);
export const deleteTranscript = id => requestJSON(`${BASE}/transcripts/${encoded(id)}`, { method: 'DELETE' });
export const transcriptAudioUrl = id => `${BASE}/transcripts/${encoded(id)}/audio`;
export const transcriptDownloadUrl = (id, format) => `${BASE}/transcripts/${encoded(id)}/download?format=${format}`;
