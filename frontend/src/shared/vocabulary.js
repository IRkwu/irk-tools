import { requestJSON } from './api.js';

export const VOCABULARY_URL = '/api/library/vocabulary';
export const REASONS = { variant: 'Error que agregaste', same: 'Suena igual', similar: 'Suena parecido' };

const rejectionOf = item => ({ word_id: item.word_id, found: item.found });

export const sendJSON = (url, body) => requestJSON(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});
export const checkWords = words => sendJSON(`${VOCABULARY_URL}/check`, { words });
export const rejectCorrection = item => sendJSON(`${VOCABULARY_URL}/rejections`, rejectionOf(item));
export const undoRejection = item => requestJSON(`${VOCABULARY_URL}/rejections?${new URLSearchParams(rejectionOf(item))}`, { method: 'DELETE' });
