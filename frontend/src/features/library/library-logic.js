export { WORD_HOLD_SECONDS, activeEntry, buildTimeline } from '../../shared/karaoke.js';
export const NO_CATALOG = 'none';
export const DOCS_COLLAPSE_WIDTH = 130;
export const DOCS_MIN_WIDTH = 200;
export const DOCS_MAX_WIDTH = 520;
export const DOCS_RAIL_WIDTH = 66;
export const DOCS_KEY_STEP = 24;

export const DOCS_LIMITS = { collapse: DOCS_COLLAPSE_WIDTH, min: DOCS_MIN_WIDTH, max: DOCS_MAX_WIDTH };
export const CATALOGS_LIMITS = { collapse: 110, min: 160, max: 360 };

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const clampWidth = (width, limits) => Math.round(Math.min(limits.max, Math.max(limits.min, width)));

export function resizeOutcome(width, limits = DOCS_LIMITS) {
  if (width < limits.collapse) return { open: false, width: null };
  return { open: true, width: clampWidth(width, limits) };
}

export function keyboardDocsWidth({ open, width, step, limits = DOCS_LIMITS }) {
  if (!open) return step > 0 ? limits.min : 0;
  return step < 0 && width <= limits.min ? 0 : width + step;
}

export function moveTargets(catalogs, currentId) {
  return [
    ...catalogs.map(catalog => ({ id: catalog.id, name: catalog.name, current: catalog.id === currentId })),
    { id: NO_CATALOG, name: 'Sin catálogo', current: currentId === null || currentId === NO_CATALOG }
  ];
}

export function parseLayout(raw) {
  const layout = { catalogsOpen: true, docsOpen: true, docsWidth: null, catalogsWidth: null };
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    return layout;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return layout;
  if (typeof saved.catalogsOpen === 'boolean') layout.catalogsOpen = saved.catalogsOpen;
  if (typeof saved.docsOpen === 'boolean') layout.docsOpen = saved.docsOpen;
  if (Number.isFinite(saved.docsWidth)) layout.docsWidth = clampWidth(saved.docsWidth, DOCS_LIMITS);
  if (Number.isFinite(saved.catalogsWidth)) layout.catalogsWidth = clampWidth(saved.catalogsWidth, CATALOGS_LIMITS);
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

export function moveItem(items, from, to) {
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function slotFromPoint(rects, y) {
  const index = rects.findIndex(rect => y < rect.top + rect.height / 2);
  return index === -1 ? rects.length : index;
}

export const targetIndex = (from, slot) => (slot > from ? slot - 1 : slot);
