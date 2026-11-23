import { catalogIconLabel } from './catalog-icons.js';
import { createIconPicker } from './icon-picker.js';
import * as api from './library-api.js';
import { el, icon } from '../../shared/dom.js';
import {
  DOCS_KEY_STEP,
  DOCS_MAX_WIDTH,
  DOCS_RAIL_WIDTH,
  NO_CATALOG,
  docMeta,
  keyboardDocsWidth,
  parseLayout,
  plural,
  resizeOutcome
} from './library-logic.js';
import { createReaderPlayer } from './reader-player.js';
import { clock } from '../../shared/time.js';

const LAYOUT_KEY = 'tools-library-layout';
const NONE_CATALOG = { id: NO_CATALOG, name: 'Sin catálogo', icon: 'inbox', tone: 'neutral' };
const SUGGESTIONS = ['Resume este catálogo', '¿Qué temas se repiten?', '¿Qué decisiones aparecen?'];
const NO_AI_NOTE = 'Tu pregunta quedó escrita, pero todavía no hay IA conectada. Cuando agreguemos Ollama, la respuesta aparecerá aquí.';
const SEARCH_DELAY_MS = 180;
const SNAP_ANIMATION_MS = 240;

function readLayout() {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_KEY));
  } catch {
    return parseLayout(null);
  }
}

export function createLibraryView({ root, audio, dialog, menu, iconPopover }) {
  const player = createReaderPlayer(audio);
  const iconPicker = createIconPicker(iconPopover);
  const state = {
    catalogs: [],
    uncategorized: { count: 0, duration: 0, words: 0 },
    catalogId: null,
    docs: [],
    docId: null,
    doc: null,
    tab: 'text',
    query: '',
    pane: 'catalogs',
    catalogForm: null,
    renaming: false,
    renameError: '',
    chats: new Map(),
    draft: '',
    layout: readLayout()
  };
  let docsToken = 0;
  let docToken = 0;
  let searchTimer = 0;
  let drag = null;
  let menuTarget = null;
  let readerElements = null;

  const message = el('p', { class: 'library-message', role: 'alert', hidden: true });
  const catalogsColumn = el('div', { class: 'explorer-column is-catalogs' });
  const docsColumn = el('div', { class: 'explorer-column is-docs' });
  const resizer = el('div', {
    class: 'docs-resizer',
    id: 'library-docs-resizer',
    role: 'separator',
    tabindex: 0,
    'aria-orientation': 'vertical',
    'aria-label': 'Ancho de transcripciones',
    'aria-valuemin': DOCS_RAIL_WIDTH,
    'aria-valuemax': DOCS_MAX_WIDTH,
    'aria-valuenow': DOCS_RAIL_WIDTH,
    title: 'Arrastra para cambiar el ancho'
  });
  const detailColumn = el('div', { class: 'explorer-column is-detail' });
  const explorer = el('div', { class: 'explorer' }, catalogsColumn, docsColumn, resizer, detailColumn);
  const emptyPanel = el('div', { class: 'panel-inner library-empty', hidden: true });
  root.replaceChildren(message, explorer, emptyPanel);

  const catalogById = id => (id === NO_CATALOG ? NONE_CATALOG : state.catalogs.find(catalog => catalog.id === id) ?? null);
  const currentCatalog = () => catalogById(state.catalogId);
  const libraryIsEmpty = () => !state.catalogs.length && !state.uncategorized.count;
  const catalogCount = id => (id === NO_CATALOG ? state.uncategorized.count : catalogById(id)?.count ?? 0);
  const docsColumnWidth = () => docsColumn.getBoundingClientRect().width;

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  async function run(operation) {
    showMessage('');
    try {
      await operation();
    } catch (error) {
      showMessage(error?.message || 'No se pudo completar la acción.');
    }
  }

  function keepFocus(render) {
    const active = document.activeElement;
    const id = active?.id;
    const selection = id && active.tagName === 'INPUT' && active.type !== 'radio' ? [active.selectionStart, active.selectionEnd] : null;
    render();
    if (!id || document.activeElement?.id === id) return;
    const next = document.getElementById(id);
    if (!next || !root.contains(next)) return;
    next.focus({ preventScroll: true });
    if (selection) next.setSelectionRange(...selection);
  }

  function saveLayout() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.layout));
    } catch {
      return;
    }
  }

  function applyLayout() {
    explorer.dataset.catalogs = state.layout.catalogsOpen ? 'open' : 'closed';
    explorer.dataset.docs = state.layout.docsOpen ? 'open' : 'closed';
    explorer.dataset.pane = state.pane;
    if (state.layout.docsWidth) explorer.style.setProperty('--docs-width', `${state.layout.docsWidth}px`);
    else explorer.style.removeProperty('--docs-width');
  }

  function syncResizer() {
    resizer.setAttribute('aria-valuenow', String(Math.round(docsColumnWidth())));
  }

  const catalogIcon = catalog => el('span', { class: `cat-icon tone-${catalog.tone}` }, icon(catalog.icon));

  const columnToggle = (column, open, label) => el('button', {
    class: 'column-add',
    id: `library-toggle-${column}-${open ? 'close' : 'open'}`,
    type: 'button',
    'data-action': 'toggle-column',
    'data-column': column,
    'aria-expanded': String(open),
    'aria-label': `${open ? 'Plegar' : 'Desplegar'} ${label}`,
    title: `${open ? 'Plegar' : 'Desplegar'} ${label}`
  }, icon(open ? 'collapse' : 'expand'));

  function catalogRow(catalog) {
    const selected = state.catalogId === catalog.id;
    const link = el('button', {
      class: `catalog-link${selected ? ' is-selected' : ''}`,
      id: `library-catalog-${catalog.id}`,
      type: 'button',
      'data-action': 'open-catalog',
      'data-id': catalog.id,
      'aria-current': selected ? 'true' : false
    }, catalogIcon(catalog), el('span', {}, catalog.name), el('b', {}, String(catalogCount(catalog.id))));
    const more = catalog.id === NO_CATALOG ? null : el('button', {
      class: 'catalog-more',
      id: `library-catalog-more-${catalog.id}`,
      type: 'button',
      'data-action': 'catalog-menu',
      'data-id': catalog.id,
      'aria-haspopup': 'menu',
      'aria-label': `Opciones de ${catalog.name}`,
      title: 'Opciones'
    }, icon('more'));
    return el('div', { class: 'catalog-row' }, link, more);
  }

  const railCatalog = catalog => el('button', {
    class: `rail-button${state.catalogId === catalog.id ? ' is-selected' : ''}`,
    id: `library-rail-catalog-${catalog.id}`,
    type: 'button',
    'data-action': 'open-catalog',
    'data-id': catalog.id,
    title: catalog.name,
    'aria-label': catalog.name
  }, catalogIcon(catalog));

  const railDoc = doc => el('button', {
    class: `rail-button${state.docId === doc.id ? ' is-selected' : ''}`,
    id: `library-rail-doc-${doc.id}`,
    type: 'button',
    'data-action': 'open-doc',
    'data-id': doc.id,
    title: doc.title,
    'aria-label': doc.title
  }, icon('text'));

  function catalogForm() {
    const form = state.catalogForm;
    if (!form) return null;
    const submitLabel = form.mode === 'edit' ? 'Guardar cambios' : 'Crear catálogo';
    const submitShortLabel = form.mode === 'edit' ? 'Guardar' : 'Crear';
    return el('form', { class: 'new-catalog', 'data-form': 'catalog', novalidate: true },
      el('div', { class: 'field-group' },
        el('label', { for: 'library-catalog-name' }, 'Nombre del catálogo'),
        el('div', { class: 'name-with-icon' },
          el('button', {
            class: 'icon-trigger',
            id: 'library-icon-trigger',
            type: 'button',
            'data-action': 'pick-icon',
            'aria-haspopup': 'dialog',
            'aria-expanded': 'false',
            'aria-label': `Elegir ícono. Actual: ${catalogIconLabel(form.icon)}`,
            title: 'Elegir ícono'
          }, icon(form.icon), icon('chevron')),
          el('input', { id: 'library-catalog-name', name: 'name', type: 'text', maxlength: 40, placeholder: 'Ej.: Podcast', autocomplete: 'off', value: form.name }))),
      form.error ? el('p', { class: 'library-form-error', role: 'alert' }, form.error) : null,
      el('div', { class: 'new-actions' },
        el('button', { class: 'text-button form-cancel', type: 'button', 'data-action': 'cancel-catalog', 'aria-label': 'Cancelar', title: 'Cancelar' },
          el('span', { class: 'cancel-label' }, 'Cancelar'),
          icon('close')),
        el('button', { class: 'primary-button form-submit', type: 'submit', 'aria-label': submitLabel },
          el('span', { class: 'submit-long' }, submitLabel),
          el('span', { class: 'submit-short' }, submitShortLabel))));
  }

  function renderCatalogs() {
    catalogsColumn.replaceChildren(
      el('div', { class: 'col-full' },
        el('div', { class: 'column-title' },
          el('span', {}, 'Catálogos'),
          el('span', { class: 'column-actions' },
            el('button', { class: 'column-add', id: 'library-new-catalog', type: 'button', 'data-action': 'new-catalog', 'aria-label': 'Nuevo catálogo', title: 'Nuevo catálogo' }, icon('plus')),
            columnToggle('catalogs', true, 'catálogos'))),
        libraryIsEmpty() ? null : catalogForm(),
        el('nav', { class: 'catalog-nav', 'aria-label': 'Catálogos' },
          state.catalogs.map(catalogRow),
          el('div', { class: 'catalog-nav-divider' }),
          catalogRow(NONE_CATALOG))),
      el('div', { class: 'col-rail' },
        columnToggle('catalogs', false, 'catálogos'),
        el('nav', { class: 'rail-list', 'aria-label': 'Catálogos' },
          state.catalogs.map(railCatalog),
          el('div', { class: 'rail-divider' }),
          railCatalog(NONE_CATALOG)),
        el('button', { class: 'rail-button', id: 'library-rail-new-catalog', type: 'button', 'data-action': 'new-catalog', title: 'Nuevo catálogo', 'aria-label': 'Nuevo catálogo' }, icon('plus'))));
  }

  function docList() {
    if (state.docs.length) {
      return el('div', { class: 'doc-list' }, state.docs.map(doc => el('button', {
        class: `doc-row${state.docId === doc.id ? ' is-selected' : ''}`,
        id: `library-doc-${doc.id}`,
        type: 'button',
        'data-action': 'open-doc',
        'data-id': doc.id
      }, el('span', { class: 'doc-title' }, doc.title), el('span', { class: 'doc-meta' }, docMeta(doc)))));
    }
    if (state.query.trim()) return el('div', { class: 'doc-list' }, el('p', { class: 'doc-meta' }, 'No hay coincidencias.'));
    return el('div', { class: 'doc-list' }, el('div', { class: 'empty-note' }, el('strong', {}, 'Catálogo vacío'), 'Guarda aquí una transcripción desde Transcribir audio.'));
  }

  function renderDocs() {
    const catalog = currentCatalog() ?? NONE_CATALOG;
    docsColumn.replaceChildren(
      el('div', { class: 'col-full' },
        el('button', { class: 'back-button pane-back', type: 'button', 'data-action': 'pane', 'data-value': 'catalogs' }, icon('back'), 'Catálogos'),
        el('div', { class: 'column-title' },
          el('span', { class: 'column-name' }, catalog.name),
          el('span', { class: 'column-actions' }, el('span', {}, String(catalogCount(catalog.id))), columnToggle('docs', true, 'transcripciones'))),
        el('div', { class: 'search-box' },
          icon('search'),
          el('input', { id: 'library-search', type: 'search', placeholder: `Buscar en ${catalog.name}`, 'aria-label': `Buscar en ${catalog.name}`, value: state.query })),
        docList()),
      el('div', { class: 'col-rail' },
        columnToggle('docs', false, 'transcripciones'),
        el('button', { class: 'rail-button', id: 'library-rail-search', type: 'button', 'data-action': 'open-search', title: `Buscar en ${catalog.name}`, 'aria-label': `Buscar en ${catalog.name}` }, icon('search')),
        el('div', { class: 'rail-divider' }),
        el('nav', { class: 'rail-list', 'aria-label': `Transcripciones de ${catalog.name}` }, state.docs.map(railDoc))));
  }

  const tabButton = (value, iconName, label) => el('button', {
    id: `library-tab-${value}`,
    type: 'button',
    role: 'tab',
    'aria-selected': String(state.tab === value),
    'data-action': 'tab',
    'data-value': value
  }, icon(iconName), label);

  function assignSelect(doc) {
    const options = [el('option', { value: '' }, 'Sin catálogo'), ...state.catalogs.map(catalog => el('option', { value: catalog.id }, catalog.name))];
    const select = el('select', { id: 'library-assign', 'data-assign': doc.id, 'aria-label': `Catálogo de ${doc.title}` }, options);
    select.value = doc.catalog_id ?? '';
    return select;
  }

  function readerHead(doc) {
    const meta = el('p', { class: 'doc-meta' }, `${docMeta(doc)} · Modelo ${doc.model}`);
    if (state.renaming) {
      return el('header', { class: 'reader-head' },
        el('form', { class: 'rename-form', 'data-form': 'rename', novalidate: true },
          el('label', { class: 'visually-hidden', for: 'library-rename' }, 'Título de la transcripción'),
          el('input', { id: 'library-rename', name: 'title', type: 'text', maxlength: 120, autocomplete: 'off', value: doc.title }),
          el('button', { class: 'primary-button', type: 'submit' }, 'Guardar'),
          el('button', { class: 'text-button', type: 'button', 'data-action': 'cancel-rename' }, 'Cancelar')),
        state.renameError ? el('p', { class: 'library-form-error', role: 'alert' }, state.renameError) : null,
        meta);
    }
    return el('header', { class: 'reader-head' },
      el('div', { class: 'reader-title' },
        el('h2', {}, doc.title),
        el('button', { class: 'catalog-more', id: 'library-doc-more', type: 'button', 'data-action': 'doc-menu', 'aria-haspopup': 'menu', 'aria-label': `Opciones de ${doc.title}`, title: 'Opciones' }, icon('more'))),
      meta);
  }

  function readerPanel() {
    const doc = state.doc;
    if (!doc) return el('div', { class: 'empty-note' }, el('strong', {}, 'Elige una transcripción'), 'Su texto aparecerá aquí.');
    const playButton = el('button', { class: 'player-toggle', id: 'library-play', type: 'button', 'aria-label': 'Reproducir' }, icon('', 'library-play-icon'));
    const timeLabel = el('span', { id: 'library-time' }, '00:00');
    const range = el('input', { id: 'library-range', type: 'range', min: 0, max: doc.duration_seconds, step: 0.1, value: '0', 'aria-label': 'Posición del audio' });
    const note = el('p', { class: 'reader-audio-note', hidden: true }, 'No se encontró el audio');
    const box = el('div', { class: 'transcript reader-text', id: 'library-text', tabindex: 0, 'aria-label': 'Texto de la transcripción' });
    readerElements = { playButton, playIcon: playButton.querySelector('path'), timeLabel, range, note, box };
    return el('article', { class: 'reader' },
      readerHead(doc),
      el('div', { class: 'reader-tools' },
        el('div', { class: 'field-group' }, el('label', { for: 'library-assign' }, 'Catálogo'), assignSelect(doc)),
        el('a', { class: 'secondary-button', href: api.transcriptDownloadUrl(doc.id, 'txt'), download: true }, 'Descargar TXT'),
        el('a', { class: 'secondary-button', href: api.transcriptDownloadUrl(doc.id, 'srt'), download: true }, 'Descargar SRT')),
      el('div', { class: 'transcribe-player reader-player' }, playButton, timeLabel, range, el('span', {}, clock(doc.duration_seconds))),
      note,
      box);
  }

  function chatPanel(catalog) {
    if (!catalog || catalog.id === NO_CATALOG) {
      return el('div', { class: 'ask' }, el('div', { class: 'empty-note' }, el('strong', {}, 'Primero asígnales un catálogo'), 'Las preguntas funcionan sobre un catálogo, así las respuestas no mezclan temas.'));
    }
    const messages = state.chats.get(catalog.id) ?? [];
    const log = messages.length
      ? messages.map(item => el('div', { class: `msg ${item.role === 'user' ? 'is-user' : 'is-note'}` }, el('p', {}, item.text)))
      : el('div', { class: 'ask-empty' },
        el('span', { class: `cat-icon is-large tone-${catalog.tone}` }, icon(catalog.icon)),
        el('h3', {}, `Pregúntale a ${catalog.name}`),
        el('p', {}, 'Las respuestas saldrán solo de las transcripciones de este catálogo, con enlaces al momento exacto del audio.'),
        el('div', { class: 'suggestions' }, SUGGESTIONS.map(text => el('button', { type: 'button', 'data-action': 'suggest', 'data-text': text }, text))));
    const input = el('textarea', { id: 'library-ask', name: 'question', rows: 1, placeholder: `Pregunta sobre ${catalog.name}…`, 'aria-label': `Pregunta sobre ${catalog.name}` }, state.draft);
    return el('div', { class: 'ask' },
      el('div', { class: 'ask-status' }, el('span', { class: 'status-dot', 'aria-hidden': 'true' }), 'Ollama todavía no está conectado. Esta es la base de la interfaz.'),
      el('div', { class: 'ask-log', id: 'library-ask-log', 'aria-live': 'polite' }, log),
      el('form', { class: 'ask-composer', 'data-form': 'ask' }, input, el('button', { class: 'primary-button', type: 'submit' }, 'Preguntar')),
      el('p', { class: 'ask-scope' }, `Buscará en ${plural(catalogCount(catalog.id), 'transcripción', 'transcripciones')}.`));
  }

  function renderDetail() {
    player.unmount();
    readerElements = null;
    const catalog = currentCatalog() ?? NONE_CATALOG;
    const body = state.tab === 'ask' ? chatPanel(catalog) : readerPanel();
    detailColumn.replaceChildren(
      el('button', { class: 'back-button pane-back', type: 'button', 'data-action': 'pane', 'data-value': 'docs' }, icon('back'), catalog.name),
      el('div', { class: 'tab-row', role: 'tablist', 'aria-label': 'Contenido del catálogo' }, tabButton('text', 'text', 'Texto'), tabButton('ask', 'chat', 'Preguntar')),
      body);
    if (readerElements && state.doc) player.mount(state.doc, readerElements);
    const log = document.getElementById('library-ask-log');
    if (log?.querySelector('.msg')) log.scrollTop = log.scrollHeight;
  }

  function renderEmpty() {
    const isEmpty = libraryIsEmpty();
    explorer.hidden = isEmpty;
    emptyPanel.hidden = !isEmpty;
    if (!isEmpty) return;
    emptyPanel.replaceChildren(
      catalogForm() ?? el('div', { class: 'empty-note' },
        el('strong', {}, 'Crea tu primer catálogo'),
        'Por ejemplo Reuniones, Tesis o una campaña de juego. Después guarda ahí tus transcripciones.',
        el('br'),
        el('button', { class: 'primary-button', type: 'button', 'data-action': 'new-catalog' }, 'Nuevo catálogo')));
  }

  function renderAll() {
    applyLayout();
    renderEmpty();
    keepFocus(() => {
      renderCatalogs();
      renderDocs();
    });
    syncResizer();
  }

  async function loadDoc() {
    const token = ++docToken;
    if (!state.docId) {
      state.doc = null;
      renderDetail();
      return;
    }
    if (state.doc?.id === state.docId) return;
    let doc;
    try {
      doc = await api.fetchTranscript(state.docId);
    } catch (error) {
      if (token !== docToken) return;
      state.doc = null;
      renderDetail();
      throw error;
    }
    if (token !== docToken) return;
    state.doc = doc;
    state.renaming = false;
    renderDetail();
  }

  async function loadDocs() {
    const token = ++docsToken;
    if (state.catalogId === null) {
      state.docs = [];
      state.docId = null;
      keepFocus(renderDocs);
      await loadDoc();
      return;
    }
    const data = await api.listTranscripts(state.catalogId, state.query);
    if (token !== docsToken) return;
    state.docs = data.transcripts;
    if (!state.query.trim() && !state.docs.some(doc => doc.id === state.docId)) state.docId = state.docs[0]?.id ?? null;
    keepFocus(renderDocs);
    await loadDoc();
  }

  async function reload() {
    const data = await api.fetchLibrary();
    state.catalogs = data.catalogs;
    state.uncategorized = data.uncategorized;
    if (!currentCatalog() || state.catalogId === null) {
      state.catalogId = state.catalogs[0]?.id ?? (state.uncategorized.count ? NO_CATALOG : null);
    }
    renderAll();
    await loadDocs();
  }

  function selectCatalog(id) {
    state.catalogId = id;
    state.docId = null;
    state.doc = null;
    state.query = '';
    state.pane = 'docs';
    state.catalogForm = null;
    state.renaming = false;
    state.draft = '';
    applyLayout();
    keepFocus(renderCatalogs);
  }

  function toggleColumn(column) {
    const key = column === 'catalogs' ? 'catalogsOpen' : 'docsOpen';
    state.layout[key] = !state.layout[key];
    applyLayout();
    saveLayout();
    document.getElementById(`library-toggle-${column}-${state.layout[key] ? 'close' : 'open'}`)?.focus({ preventScroll: true });
  }

  function resizeDocs(width) {
    const outcome = resizeOutcome(width);
    if (outcome.open) state.layout.docsWidth = outcome.width;
    if (outcome.open !== state.layout.docsOpen) {
      state.layout.docsOpen = outcome.open;
      if (drag) {
        drag.snapUntil = performance.now() + SNAP_ANIMATION_MS;
        explorer.classList.remove('is-resizing');
      }
    }
    applyLayout();
    syncResizer();
  }

  function endDrag() {
    if (!drag) return;
    explorer.classList.remove('is-resizing');
    if (!state.layout.docsOpen) state.layout.docsWidth = drag.restoreWidth;
    else if (performance.now() >= drag.snapUntil) state.layout.docsWidth = Math.round(docsColumnWidth());
    drag = null;
    applyLayout();
    saveLayout();
  }

  function openMenu(button, target, items) {
    if (menu.matches(':popover-open')) menu.hidePopover();
    menuTarget = target;
    menu.replaceChildren(...items.map(item => el('button', {
      class: `library-menu-item${item.danger ? ' is-danger' : ''}`,
      type: 'button',
      role: 'menuitem',
      'data-menu-action': item.action
    }, item.label)));
    menu.showPopover();
    const rect = button.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
    const below = rect.bottom + 4;
    const top = below + menu.offsetHeight > window.innerHeight ? Math.max(8, rect.top - menu.offsetHeight - 4) : below;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.querySelector('button')?.focus();
  }

  function confirmDelete(title, text) {
    dialog.querySelector('#library-confirm-title').textContent = title;
    dialog.querySelector('#library-confirm-text').textContent = text;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    });
  }

  async function removeCatalog(id) {
    const catalog = catalogById(id);
    if (!catalog) return;
    const count = catalogCount(id);
    const consequence = count === 0
      ? 'El catálogo está vacío.'
      : count === 1
        ? 'Su transcripción pasará a Sin catálogo.'
        : `Sus ${plural(count, 'transcripción', 'transcripciones')} pasarán a Sin catálogo.`;
    const accepted = await confirmDelete(`Eliminar ${catalog.name}`, consequence);
    if (!accepted) return;
    await api.deleteCatalog(id);
    if (state.catalogId === id) {
      state.catalogId = null;
      state.docId = null;
      state.doc = null;
    } else if (state.doc?.catalog_id === id) {
      state.doc.catalog_id = null;
    }
    await reload();
    renderDetail();
  }

  async function removeDoc() {
    const doc = state.doc;
    if (!doc) return;
    const accepted = await confirmDelete(`Eliminar ${doc.title}`, 'Se borrarán el texto y el audio. No se puede deshacer.');
    if (!accepted) return;
    player.release();
    try {
      await api.deleteTranscript(doc.id);
    } catch (error) {
      renderDetail();
      throw error;
    }
    state.docId = null;
    state.doc = null;
    await reload();
  }

  async function submitCatalog(form) {
    const data = new FormData(form);
    const name = String(data.get('name') ?? '').trim();
    const current = state.catalogForm;
    const iconName = current.icon;
    current.name = name;
    if (!name) {
      current.error = 'Escribe un nombre.';
      renderAll();
      document.getElementById('library-catalog-name')?.focus();
      return;
    }
    let created = null;
    try {
      if (current.mode === 'edit') await api.updateCatalog(current.id, { name, icon: iconName });
      else created = await api.createCatalog(name, iconName);
    } catch (error) {
      current.error = error?.message || 'No se pudo guardar el catálogo.';
      renderAll();
      document.getElementById('library-catalog-name')?.focus();
      return;
    }
    if (current.mode === 'edit') {
      state.catalogForm = null;
      await reload();
      renderDetail();
      return;
    }
    selectCatalog(created.id);
    await reload();
  }

  async function submitRename(form) {
    const doc = state.doc;
    const title = String(new FormData(form).get('title') ?? '').trim();
    if (!title) {
      state.renameError = 'Escribe un título.';
      renderDetail();
      document.getElementById('library-rename')?.focus();
      return;
    }
    let updated;
    try {
      updated = await api.updateTranscript(doc.id, { title });
    } catch (error) {
      if (state.doc?.id !== doc.id) throw error;
      state.renameError = error?.message || 'No se pudo renombrar.';
      renderDetail();
      document.getElementById('library-rename')?.focus();
      return;
    }
    doc.title = updated.title;
    if (state.doc?.id === doc.id) {
      state.renaming = false;
      state.renameError = '';
      renderDetail();
    }
    await loadDocs();
  }

  function ask(text) {
    const question = text.trim();
    if (!question || state.catalogId === NO_CATALOG || state.catalogId === null) return;
    const log = state.chats.get(state.catalogId) ?? [];
    log.push({ role: 'user', text: question }, { role: 'note', text: NO_AI_NOTE });
    state.chats.set(state.catalogId, log);
    state.draft = '';
    renderDetail();
    document.getElementById('library-ask')?.focus();
  }

  const actions = {
    'toggle-column': button => toggleColumn(button.dataset.column),
    'new-catalog': () => {
      state.layout.catalogsOpen = true;
      state.pane = 'catalogs';
      state.catalogForm = state.catalogForm?.mode === 'create' ? null : { mode: 'create', id: null, name: '', icon: 'folder', error: '' };
      saveLayout();
      renderAll();
      if (state.catalogForm) document.getElementById('library-catalog-name')?.focus();
    },
    'cancel-catalog': () => {
      iconPicker.close();
      state.catalogForm = null;
      renderAll();
    },
    'pick-icon': button => iconPicker.open(button, state.catalogForm.icon, id => {
      if (!state.catalogForm) return;
      state.catalogForm.icon = id;
      const trigger = document.getElementById('library-icon-trigger');
      if (!trigger) return;
      trigger.replaceChildren(icon(id), icon('chevron'));
      trigger.setAttribute('aria-label', `Elegir ícono. Actual: ${catalogIconLabel(id)}`);
      trigger.focus();
    }),
    'open-catalog': button => run(async () => {
      selectCatalog(button.dataset.id);
      await loadDocs();
    }),
    'open-doc': button => run(async () => {
      state.docId = button.dataset.id;
      state.tab = 'text';
      state.pane = 'detail';
      applyLayout();
      keepFocus(renderDocs);
      if (state.doc?.id === state.docId) {
        docToken += 1;
        renderDetail();
      } else await loadDoc();
    }),
    'open-search': () => {
      state.layout.docsOpen = true;
      saveLayout();
      applyLayout();
      document.getElementById('library-search')?.focus();
    },
    pane: button => {
      state.pane = button.dataset.value;
      applyLayout();
    },
    tab: button => {
      state.tab = button.dataset.value;
      keepFocus(renderDetail);
    },
    suggest: button => ask(button.dataset.text),
    'catalog-menu': button => openMenu(button, { type: 'catalog', id: button.dataset.id }, [
      { action: 'edit', label: 'Editar' },
      { action: 'delete', label: 'Eliminar', danger: true }
    ]),
    'doc-menu': button => openMenu(button, { type: 'doc', id: state.doc?.id }, [
      { action: 'rename', label: 'Renombrar' },
      { action: 'delete', label: 'Eliminar', danger: true }
    ]),
    'cancel-rename': () => {
      state.renaming = false;
      state.renameError = '';
      renderDetail();
    }
  };

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (button) actions[button.dataset.action](button);
  });

  menu.addEventListener('click', event => {
    const item = event.target.closest('[data-menu-action]');
    if (!item || !menuTarget) return;
    const target = menuTarget;
    menuTarget = null;
    menu.hidePopover();
    if (target.type === 'catalog' && item.dataset.menuAction === 'edit') {
      const catalog = catalogById(target.id);
      state.catalogForm = { mode: 'edit', id: catalog.id, name: catalog.name, icon: catalog.icon, error: '' };
      renderAll();
      document.getElementById('library-catalog-name')?.focus();
    } else if (target.type === 'catalog') {
      run(() => removeCatalog(target.id));
    } else if (item.dataset.menuAction === 'rename') {
      state.renaming = true;
      state.renameError = '';
      renderDetail();
      document.getElementById('library-rename')?.select();
    } else {
      run(removeDoc);
    }
  });

  root.addEventListener('submit', event => {
    event.preventDefault();
    const kind = event.target.dataset.form;
    if (kind === 'catalog') run(() => submitCatalog(event.target));
    if (kind === 'rename') run(() => submitRename(event.target));
    if (kind === 'ask') ask(new FormData(event.target).get('question') ?? '');
  });

  root.addEventListener('input', event => {
    if (event.target.id === 'library-catalog-name' && state.catalogForm) state.catalogForm.name = event.target.value;
    if (event.target.id === 'library-ask') state.draft = event.target.value;
    if (event.target.id !== 'library-search') return;
    state.query = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => run(loadDocs), SEARCH_DELAY_MS);
  });

  root.addEventListener('change', event => {
    if (!event.target.dataset.assign) return;
    const select = event.target;
    const catalogId = select.value || null;
    const doc = state.doc;
    run(async () => {
      try {
        await api.updateTranscript(doc.id, { catalog_id: catalogId });
      } catch (error) {
        if (state.doc?.id === doc.id) select.value = doc.catalog_id ?? '';
        throw error;
      }
      doc.catalog_id = catalogId;
      if (state.doc?.id === doc.id) {
        state.catalogId = catalogId ?? NO_CATALOG;
        state.query = '';
      }
      await reload();
    });
  });

  root.addEventListener('keydown', event => {
    if (event.target.id === 'library-ask' && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask(event.target.value);
    }
    if (event.target === resizer && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const step = event.key === 'ArrowLeft' ? -DOCS_KEY_STEP : DOCS_KEY_STEP;
      resizeDocs(keyboardDocsWidth({ open: state.layout.docsOpen, width: docsColumnWidth(), step }));
      saveLayout();
    }
  });

  resizer.addEventListener('pointerdown', event => {
    event.preventDefault();
    resizer.focus({ preventScroll: true });
    resizer.setPointerCapture(event.pointerId);
    drag = { startX: event.clientX, startWidth: docsColumnWidth(), restoreWidth: state.layout.docsWidth, snapUntil: 0 };
    explorer.classList.add('is-resizing');
  });
  resizer.addEventListener('pointermove', event => {
    if (!drag) return;
    explorer.classList.toggle('is-resizing', performance.now() >= drag.snapUntil);
    resizeDocs(drag.startWidth + event.clientX - drag.startX);
  });
  resizer.addEventListener('pointerup', endDrag);
  resizer.addEventListener('pointercancel', endDrag);
  const syncAfterTransition = event => {
    if (event.target === explorer && docsColumnWidth() > 0) syncResizer();
  };
  explorer.addEventListener('transitionend', syncAfterTransition);
  explorer.addEventListener('transitioncancel', syncAfterTransition);

  applyLayout();

  return {
    show: () => run(reload),
    hide() {
      iconPicker.close();
      player.pause();
    },
    open({ catalogId, transcriptId }) {
      state.catalogId = catalogId ?? NO_CATALOG;
      state.docId = transcriptId;
      state.doc = null;
      state.query = '';
      state.tab = 'text';
      state.pane = 'detail';
      state.catalogForm = null;
      return run(reload);
    }
  };
}
