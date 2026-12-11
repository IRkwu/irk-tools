import { metadataSuffix } from './metadata-texts.js';

export const SAME_FORMAT = { id: 'same', name: 'Mismo formato', description: 'Solo quita metadatos · Sin pérdida', light: 1, fidelity: 3 };
export const SAME_LOCKED_DETAIL = 'Con «Mismo formato» siempre se quitan';
export const SAME_ACTION = 'Quitar metadatos';
export const SAME_FORMAT_LABEL = 'El mismo';

const LABELS = { jpeg: 'JPG', webp: 'WebP', webm: 'WebM' };
const NOTES = {
  image: ['Sin recomprimir.', ' La imagen queda igual: mismo formato, sin pérdida, con su perfil de color y su giro.'],
  audio: ['Sin recodificar.', ' Cada audio queda en su formato y suena igual; solo se quitan los metadatos.']
};
const KINDS = {
  image: { one: 'Imagen', many: 'imágenes', zip: 'imagenes.zip', empty: ['Imágenes sin metadatos', 'Cada imagen en su formato · Una imagen o un ZIP con el lote'], extra: [] },
  audio: { one: 'Audio', many: 'audios', zip: 'audios.zip', empty: ['Audios sin metadatos', 'Cada audio en su formato · Un archivo o un ZIP con el lote'], extra: ['Sin recodificar'] }
};

export function extensionLabel(name) {
  const text = String(name ?? '');
  const dot = text.lastIndexOf('.');
  const extension = dot > 0 ? text.slice(dot + 1).toLowerCase() : '';
  return LABELS[extension] ?? extension.toUpperCase();
}

function listLabels(names) {
  const labels = [...new Set(names.map(extensionLabel))];
  return labels.length < 2 ? labels[0] ?? '' : `${labels.slice(0, -1).join(', ')} y ${labels.at(-1)}`;
}

export function sameBadge(names) {
  if (!names.length) return '—';
  return names.length === 1 ? extensionLabel(names[0]) : 'ZIP';
}

export function sameOutput(kind, names) {
  const spec = KINDS[kind];
  if (!names.length) return { name: spec.empty[0], detail: spec.empty[1] };
  if (names.length === 1) {
    return { name: names[0], detail: [`${spec.one} ${extensionLabel(names[0])}`, ...spec.extra, metadataSuffix(true)].join(' · ') };
  }
  return { name: spec.zip, detail: [`${names.length} ${spec.many}`, listLabels(names), ...spec.extra, metadataSuffix(true), 'ZIP'].join(' · ') };
}

export function sameVideoOutput(name, resolution) {
  if (!name) return { name: 'Video sin metadatos', detail: 'Mismo formato · El resultado listo se mostrará en el panel lateral.' };
  return { name, detail: [extensionLabel(name), 'Sin recodificar', resolution === '—' ? '' : resolution, metadataSuffix(true)].filter(Boolean).join(' · ') };
}

export function sameNote(kind, name) {
  if (kind !== 'video') return NOTES[kind];
  return ['Sin recodificar.', ` El video queda en ${extensionLabel(name) || 'su formato'}, con la misma imagen y sonido. Tarda segundos.`];
}
