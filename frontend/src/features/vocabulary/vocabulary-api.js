import { requestJSON } from '../../shared/api.js';

const BASE = '/api/library/vocabulary';

const sendJSON = (url, body) => requestJSON(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});
const rejectionOf = item => ({ word_id: item.word_id, found: item.found });

export const fetchWords = () => requestJSON(BASE, { method: 'GET' });
export const addWord = (text, variant) => sendJSON(BASE, { text, variant });
export const deleteWord = id => requestJSON(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const fetchReview = catalog => requestJSON(`${BASE}/review?${new URLSearchParams({ catalog })}`, { method: 'GET' });
export const rejectCorrection = item => sendJSON(`${BASE}/rejections`, rejectionOf(item));
export const undoRejection = item => requestJSON(`${BASE}/rejections?${new URLSearchParams(rejectionOf(item))}`, { method: 'DELETE' });
export const applyChanges = changes => sendJSON(`${BASE}/apply`, { changes });
