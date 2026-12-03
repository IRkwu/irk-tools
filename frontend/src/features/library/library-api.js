import { APIError, messageFromResponse, requestJSON } from '../../shared/api.js';
import { createLineReader } from './ask-logic.js';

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
export const reorderCatalogs = ids => sendJSON(`${BASE}/catalogs/order`, 'PUT', { ids });
export const reorderTranscripts = (catalog, ids) => sendJSON(`${BASE}/transcripts/order`, 'PUT', { catalog, ids });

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

export const fetchAskStatus = catalogId => requestJSON(`${BASE}/ask/status?${new URLSearchParams({ catalog: catalogId })}`, { method: 'GET' });
export const listConversations = catalogId => requestJSON(`${BASE}/catalogs/${encoded(catalogId)}/conversations`, { method: 'GET' });
export const createConversation = catalogId => requestJSON(`${BASE}/catalogs/${encoded(catalogId)}/conversations`, { method: 'POST' });
export const fetchConversation = id => requestJSON(`${BASE}/conversations/${encoded(id)}`, { method: 'GET' });
export const renameConversation = (id, title) => sendJSON(`${BASE}/conversations/${encoded(id)}`, 'PATCH', { title });
export const deleteConversation = id => requestJSON(`${BASE}/conversations/${encoded(id)}`, { method: 'DELETE' });

export async function askQuestion(id, question, onEvent, signal) {
  let response;
  try {
    response = await fetch(`${BASE}/conversations/${encoded(id)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
      signal
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new APIError('No se pudo conectar con la herramienta local. Revisa que siga en ejecución e inténtalo otra vez.');
  }
  if (!response.ok) {
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    throw new APIError(messageFromResponse(data, response.status), response.status);
  }
  const reader = response.body.getReader();
  const lines = createLineReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      for (const event of lines.push(value, done)) onEvent(event);
      if (done) return;
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new APIError('La respuesta se interrumpió. Vuelve a intentar.');
  }
}
