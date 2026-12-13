import { clock } from '../../shared/time.js';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const dayStart = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const folded = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export function editedLabel(iso, now = new Date()) {
  const date = new Date(iso);
  const days = Math.round((dayStart(now) - dayStart(date)) / 86400000);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (days <= 0) return `Editado hoy, ${time}`;
  if (days === 1) return `Editado ayer, ${time}`;
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `Editado el ${date.getDate()} ${MONTHS[date.getMonth()]}${year}`;
}

export function cueCountLabel(count) {
  return count === 1 ? '1 subtítulo' : `${count} subtítulos`;
}

export function pickedCountLabel(count) {
  return `${count} seleccionados`;
}

export function statusNote(project) {
  if (project.status === 'missing') return { text: 'No se encontró el video', tone: 'is-missing' };
  const count = cueCountLabel(project.cue_count);
  return project.status === 'exported'
    ? { text: `Video exportado · ${count}`, tone: 'is-done' }
    : { text: `En edición · ${count}`, tone: '' };
}

export function filterProjects(projects, query) {
  const wanted = folded(query);
  return projects.filter(project => folded(project.name).includes(wanted));
}

export function outputName(name) {
  return `${name}-subtitulado.mp4`;
}

export function locateText(project, remote) {
  const place = project.source_path ?? project.source_name;
  if (project.status === 'missing') {
    return `No se encontró ${project.source_path ? 'en ' : ''}${place}. Tus subtítulos y el estilo siguen guardados.`;
  }
  if (remote) return 'El video que elijas se subirá al PC y quedará como copia del proyecto.';
  if (project.copied) return 'Este proyecto usa una copia guardada por la app. Si eliges el video en tu PC, se usará ese y se borrará la copia.';
  return `Ahora usa ${place}. Elige otra ubicación si lo moviste.`;
}

export function mismatchText(found, expected) {
  return `Este video dura ${clock(found)} y el del proyecto, ${clock(expected)}. Los subtítulos pueden quedar desfasados.`;
}
