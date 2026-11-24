export { WORD_HOLD_SECONDS, activeEntry, buildTimeline } from '../../shared/karaoke.js';
export const NO_CATALOG = 'none';
export const DOCS_COLLAPSE_WIDTH = 130;
export const DOCS_MIN_WIDTH = 200;
export const DOCS_MAX_WIDTH = 520;
export const DOCS_RAIL_WIDTH = 66;
export const DOCS_KEY_STEP = 24;

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const clampDocsWidth = width => Math.round(Math.min(DOCS_MAX_WIDTH, Math.max(DOCS_MIN_WIDTH, width)));

export function resizeOutcome(width) {
  if (width < DOCS_COLLAPSE_WIDTH) return { open: false, width: null };
  return { open: true, width: clampDocsWidth(width) };
}

export function keyboardDocsWidth({ open, width, step }) {
  if (!open) return step > 0 ? DOCS_MIN_WIDTH : 0;
  return step < 0 && width <= DOCS_MIN_WIDTH ? 0 : width + step;
}

export function parseLayout(raw) {
  const layout = { catalogsOpen: true, docsOpen: true, docsWidth: null };
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    return layout;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return layout;
  if (typeof saved.catalogsOpen === 'boolean') layout.catalogsOpen = saved.catalogsOpen;
  if (typeof saved.docsOpen === 'boolean') layout.docsOpen = saved.docsOpen;
  if (Number.isFinite(saved.docsWidth)) layout.docsWidth = clampDocsWidth(saved.docsWidth);
  return layout;
}

export function plural(count, one, many) {
  return `${count.toLocaleString('es-CL')} ${count === 1 ? one : many}`;
}

export function longDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  const hours = Math.floor(minutes / 60);
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function shortDate(iso) {
  const date = new Date(iso);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

export function docMeta(doc) {
  return `${shortDate(doc.created_at)} · ${longDuration(doc.duration_seconds)} · ${plural(doc.word_count, 'palabra', 'palabras')}`;
}
