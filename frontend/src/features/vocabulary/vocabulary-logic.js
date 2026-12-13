import { clock } from '../../shared/time.js';
import { plural } from '../library/library-logic.js';

const PLAY_MARGIN_SECONDS = 1;
const REASONS = { variant: 'Error que agregaste', same: 'Suena igual', similar: 'Suena parecido' };
export const IDLE_MESSAGE = 'El audio y los tiempos no cambian.';

const correctionKey = item => `${item.word_id}\n${item.found}`;
const matchKey = match => `${match.transcript_id}\n${match.position}`;
const rangesKey = match => `${matchKey(match)}\n${JSON.stringify(match.ranges)}`;
const selectedMatches = item => item.matches.filter(match => match.on);
const approved = corrections => corrections.filter(item => item.status === 'approved');

export function prepareCorrections(found, previous = []) {
  const known = new Map(previous.map(item => [correctionKey(item), item]));
  return found.map(item => {
    const before = known.get(correctionKey(item));
    const off = new Set(before?.matches.filter(match => !match.on).map(matchKey));
    const matches = item.matches.map(match => ({ ...match, on: !off.has(matchKey(match)) }));
    const seen = new Set(before?.matches.map(rangesKey));
    const unchanged = item.matches.every(match => seen.has(rangesKey(match)));
    const status = before?.status === 'approved' && unchanged && matches.some(match => match.on) ? 'approved' : 'pending';
    return { ...item, matches, status };
  });
}

export function nextPending(corrections, index) {
  const after = corrections.findIndex((item, position) => position > index && item.status === 'pending');
  if (after !== -1) return after;
  const first = corrections.findIndex(item => item.status === 'pending');
  return first === -1 ? index : first;
}

export const canApprove = item => item.matches.some(match => match.on);

export function statusText(item) {
  if (item.status === 'approved') return `Aprobado · ${selectedMatches(item).length} de ${item.matches.length}`;
  if (item.status === 'rejected') return 'Rechazado · No se volverá a proponer';
  return `${plural(item.matches.length, 'vez', 'veces')} · ${REASONS[item.reason]}`;
}

export function approveLabel(item) {
  const count = selectedMatches(item).length;
  return count === item.matches.length ? 'Aprobar' : `Aprobar ${count} de ${item.matches.length}`;
}

export const countChanges = corrections => approved(corrections).reduce((total, item) => total + selectedMatches(item).length, 0);

export const applyLabel = count => `Aplicar ${count ? plural(count, 'cambio', 'cambios') : 'cambios'}`;

export function appliedMessage({ applied, missing }) {
  const done = `${plural(applied, 'cambio aplicado', 'cambios aplicados')}.`;
  if (!missing) return done;
  return `${done} ${missing} ya no ${missing === 1 ? 'estaba' : 'estaban'} en la transcripción.`;
}

export function changesToApply(corrections) {
  const place = match => ({ transcript_id: match.transcript_id, position: match.position });
  return approved(corrections).map(item => ({
    word_id: item.word_id,
    found: item.found,
    approved: selectedMatches(item).map(match => ({ ...place(match), ranges: match.ranges })),
    ignored: item.matches.filter(match => !match.on).map(place)
  }));
}

export const matchPlace = match => `${match.title} · ${clock(match.start)}`;

export function audioSource(match) {
  const start = Math.max(0, match.start - PLAY_MARGIN_SECONDS);
  return `/api/library/transcripts/${encodeURIComponent(match.transcript_id)}/audio#t=${start},${match.end + PLAY_MARGIN_SECONDS}`;
}

export function emptyReview({ words, transcripts }) {
  if (!transcripts) return ['Aún no hay transcripciones', 'Guarda una en Catálogos para revisarla aquí.'];
  if (!words) return ['Aún no hay palabras', 'Agrega los nombres que Whisper suele escribir mal.'];
  return ['Nada por revisar', 'Las transcripciones coinciden con tus palabras.'];
}
