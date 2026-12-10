export const CATEGORY_ORDER = ['location', 'device', 'date', 'author', 'title', 'software', 'cover'];

const NAMES = {
  location: 'Ubicación', device: 'Dispositivo', date: 'Fecha', author: 'Autor', title: 'Título', software: 'Programa', cover: 'Portada'
};
const NOUNS = { image: ['imagen', 'imágenes'], audio: ['audio', 'audios'], video: ['video', 'videos'] };

export function stripDetail(kind, strip) {
  if (!strip) return 'Se conservan como en el original';
  return kind === 'image'
    ? 'Sin ubicación, cámara, fecha ni programa · Conserva el color'
    : 'Sin ubicación, fecha, título, autor ni programa';
}

export function categoryName(category, kind) {
  return category === 'device' && kind === 'image' ? 'Cámara' : NAMES[category];
}

export function foundTitle(kind, count) {
  if (kind === 'image') return count === 1 ? 'Encontrado en la imagen' : 'Encontrado en las imágenes';
  if (kind === 'audio') return count === 1 ? 'Encontrado en el audio' : 'Encontrado en los audios';
  return 'Encontrado en el video';
}

export function summarizeScans(scans) {
  if (!scans.length) return { state: 'none', counts: {}, total: 0, failed: 0 };
  if (scans.some(scan => !scan)) return { state: 'reading', counts: {}, total: scans.length, failed: 0 };
  const counts = {};
  let failed = 0;
  for (const scan of scans) {
    if (scan.error) {
      failed += 1;
      continue;
    }
    for (const category of new Set(scan.categories)) counts[category] = (counts[category] ?? 0) + 1;
  }
  const state = failed === scans.length ? 'error' : Object.keys(counts).length ? 'found' : 'empty';
  return { state, counts, total: scans.length, failed };
}

export function pendingSummary() {
  return { state: 'pending', counts: {}, total: 1, failed: 0 };
}

export function mediaInfoSummary(entry) {
  if (!entry) return summarizeScans([]);
  if (entry.upload) return entry.upload.state === 'failed' ? summarizeScans([{ error: true }]) : pendingSummary();
  if (entry.info) {
    const found = entry.info.metadata_found;
    return summarizeScans([Array.isArray(found) ? { categories: found } : { error: true }]);
  }
  return summarizeScans([entry.infoFailed ? { error: true } : null]);
}

export function foundPills(kind, summary) {
  const [one, many] = NOUNS[kind];
  return CATEGORY_ORDER.filter(category => summary.counts[category]).map(category => {
    const count = summary.counts[category];
    const name = categoryName(category, kind);
    const text = summary.total === 1 || count === summary.total ? name : `${name} en ${count} ${count === 1 ? one : many}`;
    return { category, text, sensitive: category === 'location' };
  });
}

function failedNote(failed) {
  return failed === 1 ? '1 archivo no se pudo revisar.' : `${failed} archivos no se pudieron revisar.`;
}

export function foundStatus(summary) {
  if (summary.state === 'reading') return 'Revisando metadatos…';
  if (summary.state === 'pending') return 'Se revisará al terminar la subida.';
  if (summary.state === 'error') return 'No se pudieron revisar sus metadatos.';
  const note = summary.failed ? failedNote(summary.failed) : '';
  if (summary.state === 'empty') return note ? `No se encontraron metadatos. ${note}` : 'No se encontraron metadatos.';
  return note;
}

export function metadataSuffix(strip) {
  return strip ? 'Sin metadatos' : 'Con metadatos';
}

export function metadataRow(hasFiles, strip) {
  if (!hasFiles || strip === null) return '—';
  return strip ? 'Se quitan' : 'Se conservan';
}
