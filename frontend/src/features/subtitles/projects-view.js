import { el, icon } from '../../shared/dom.js';
import { bindDropZone } from '../../shared/drop.js';
import { clock } from '../../shared/time.js';
import './icons.js';
import { editedLabel, filterProjects, statusNote } from './project-texts.js';
import { thumbnailUrl } from './subtitles-api.js';

const LONG_PRESS_MS = 500;
const LONG_PRESS_PX = 10;

export function createProjectsView({ remote, canDrop, openMenu, onChoose, onFiles, onOpen, onLocate, onRename, onDelete, onRetry }) {
  let projects = [];
  let press = null;
  let pressed = false;

  const choose = el('button', { class: 'choose-button', type: 'button' }, 'Seleccionar archivo');
  const zone = el('div', { class: 'drop-area compact-drop sub-new' },
    el('span', { class: 'upload-icon', 'aria-hidden': 'true' }, icon('sub-upload')),
    el('div', { class: 'sub-new-copy' },
      el('strong', { 'data-drop-title': '', 'data-off-text': 'Selecciona un video' }, 'Arrastra un video aquí'),
      el('p', {}, 'MP4, MOV, MKV, WebM o AVI · Se crea un proyecto nuevo'),
      el('p', { class: 'drop-off-note', 'data-drop-off-note': '', hidden: true })),
    choose);
  const message = el('p', { class: 'sub-problem', role: 'alert', hidden: true });
  const search = el('input', { type: 'search', placeholder: 'Buscar proyecto', 'aria-label': 'Buscar proyecto', hidden: true });
  const list = el('div', { class: 'proj-list' });
  const element = el('section', { class: 'panel workspace sub-wide', 'aria-label': 'Proyectos de subtítulos' },
    zone,
    el('p', { class: 'field-hint' }, remote
      ? 'El video se sube por la red y queda una copia en el PC. Hasta 30 minutos.'
      : 'Con «Seleccionar archivo» el proyecto usa el video desde su carpeta. Si lo arrastras, se guarda una copia. Hasta 30 minutos.'),
    message,
    el('div', { class: 'proj-head' }, el('h2', {}, 'Proyectos'), search),
    list);

  function card(project) {
    const note = statusNote(project);
    const image = el('img', { src: `${thumbnailUrl(project.id)}?v=${encodeURIComponent(project.updated_at)}`, alt: '', loading: 'lazy' });
    image.addEventListener('error', () => image.remove());
    return el('li', { class: 'proj-card', 'data-id': project.id },
      el('button', { class: 'proj-open', type: 'button', 'data-open': '', 'aria-label': `Abrir ${project.name}` }),
      el('div', { class: 'proj-thumb' }, image, el('span', { class: 'proj-time' }, clock(project.duration))),
      el('div', { class: 'proj-body' },
        el('div', {},
          el('strong', { title: project.name }, project.name),
          el('small', {}, `${editedLabel(project.updated_at)}${project.copied ? ' · con copia' : ''}`),
          el('small', { class: note.tone }, note.text)),
        el('button', { class: 'proj-more', type: 'button', 'data-more': '', 'aria-haspopup': 'menu', 'aria-label': `Opciones de ${project.name}` }, icon('more'))));
  }

  function empty(title, text) {
    return el('div', { class: 'proj-empty' }, el('strong', {}, title), text);
  }

  function render() {
    search.hidden = projects.length === 0;
    const found = filterProjects(projects, search.value);
    if (!projects.length) list.replaceChildren(empty('Todavía no hay proyectos', 'Cada video que subtitules quedará aquí para retomarlo cuando quieras.'));
    else if (!found.length) list.replaceChildren(empty('Sin resultados', 'Prueba con otro nombre.'));
    else list.replaceChildren(el('ul', { class: 'proj-grid' }, found.map(card)));
  }

  const projectOf = node => projects.find(project => project.id === node.closest('.proj-card')?.dataset.id);

  function showMenu(project, x, y) {
    openMenu([
      { label: 'Buscar video…', run: () => onLocate(project) },
      { label: 'Renombrar', run: () => onRename(project) },
      { label: 'Eliminar', danger: true, run: () => onDelete(project) }
    ], x, y);
  }

  function cancelPress() {
    clearTimeout(press?.timer);
    press = null;
  }

  choose.addEventListener('click', onChoose);
  search.addEventListener('input', render);
  bindDropZone(zone, 'subtitles', (_tool, files) => onFiles([...files]), canDrop);
  list.addEventListener('click', event => {
    if (pressed) {
      pressed = false;
      return;
    }
    const more = event.target.closest('[data-more]');
    if (more) {
      const box = more.getBoundingClientRect();
      showMenu(projectOf(more), box.right - 150, box.bottom + 4);
      return;
    }
    if (event.target.closest('[data-open]')) onOpen(projectOf(event.target));
  });
  list.addEventListener('contextmenu', event => {
    const project = projectOf(event.target);
    if (!project) return;
    event.preventDefault();
    if (pressed) return;
    cancelPress();
    const box = event.target.closest('.proj-card').getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    showMenu(project, keyboard ? box.left + 12 : event.clientX, keyboard ? box.top + 12 : event.clientY);
  });
  list.addEventListener('pointerdown', event => {
    pressed = false;
    const project = projectOf(event.target);
    if (!project || event.pointerType === 'mouse') return;
    const { clientX: x, clientY: y } = event;
    press = {
      x,
      y,
      timer: setTimeout(() => {
        press = null;
        pressed = true;
        showMenu(project, x, y);
      }, LONG_PRESS_MS)
    };
  });
  list.addEventListener('pointermove', event => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_PX) cancelPress();
  });
  list.addEventListener('pointerup', cancelPress);
  list.addEventListener('pointercancel', cancelPress);

  return {
    element,
    setProjects(next) {
      projects = next;
      render();
    },
    setLoadError(text) {
      projects = [];
      search.hidden = true;
      const retry = el('button', { class: 'secondary-button', type: 'button' }, 'Reintentar');
      retry.addEventListener('click', onRetry);
      list.replaceChildren(el('div', { class: 'proj-empty' }, el('strong', {}, text), retry));
    },
    setMessage(text) {
      message.textContent = text;
      message.hidden = !text;
    },
    setPicking(picking) {
      choose.disabled = picking;
    },
    flashBlocked() {
      zone.classList.add('is-blocked');
      setTimeout(() => zone.classList.remove('is-blocked'), 3000);
    }
  };
}
