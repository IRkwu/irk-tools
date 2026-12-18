import { requestJSON } from '../../shared/api.js';
import { VOCABULARY_URL, sendJSON } from '../../shared/vocabulary.js';

export { rejectCorrection, undoRejection } from '../../shared/vocabulary.js';

export const fetchWords = () => requestJSON(VOCABULARY_URL, { method: 'GET' });
export const addWord = (text, variant) => sendJSON(VOCABULARY_URL, { text, variant });
export const deleteWord = id => requestJSON(`${VOCABULARY_URL}/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const fetchReview = catalog => requestJSON(`${VOCABULARY_URL}/review?${new URLSearchParams({ catalog })}`, { method: 'GET' });
export const applyChanges = changes => sendJSON(`${VOCABULARY_URL}/apply`, { changes });
