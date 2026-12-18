import { createAskPanel } from './ask-panel.js';
import { catalogIconLabel } from './catalog-icons.js';
import { createIconPicker } from './icon-picker.js';
import * as api from './library-api.js';
import { el, icon } from '../../shared/dom.js';
import {
  CATALOGS_LIMITS,
  DOCS_KEY_STEP,
  DOCS_LIMITS,
  DOCS_MAX_WIDTH,
  DOCS_RAIL_WIDTH,
  NO_CATALOG,
  docMeta,
  keyboardDocsWidth,
  moveItem,
  moveTargets,
  parseLayout,
  plural,
  resizeOutcome,
  targetIndex
} from './library-logic.js';
import { createReaderPlayer } from './reader-player.js';
import { createReorderDrag } from './library-reorder.js';
import { clock } from '../../shared/time.js';

const LAYOUT_KEY = 'tools-library-layout';
const NONE_CATALOG = { id: NO_CATALOG, name: 'Sin catálogo', icon: 'inbox', tone: 'neutral' };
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
    rowRename: null,
    reordering: null,
    askEnabled: false,
    layout: readLayout()
  };
  let docsToken = 0;
  let docToken = 0;
  let docIsStale = false;
  let searchTimer = 0;
  let renderingDocs = false;
  let drag = null;
  let menuTarget = null;
  let menuAnchor = null;
  let readerElements = null;
  let pendingSeek = null;

  const message = el('p', { class: 'library-message', role: 'alert', hidden: true });
  const catalogsColumn = el('div', { class: 'explorer-column is-catalogs' });
  const docsColumn = el('div', { class: 'explorer-column is-docs' });
  const makeResizer = (id, label, max) => el('div', {
    class: `docs-resizer${id === 'catalogs' ? ' catalogs-resizer' : ''}`,
    id: `library-${id}-resizer`,
    role: 'separator',
    tabindex: 0,
    'aria-orientation': 'vertical',
    'aria-label': label,
    'aria-valuemin': DOCS_RAIL_WIDTH,
    'aria-valuemax': max,
    'aria-valuenow': DOCS_RAIL_WIDTH,
    title: 'Arrastra para cambiar el ancho'
  });
  const catalogsResizer = makeResizer('catalogs', 'Ancho de catálogos', CATALOGS_LIMITS.max);
  const resizer = makeResizer('docs', 'Ancho de transcripciones', DOCS_MAX_WIDTH);
  const detailColumn = el('div', { class: 'explorer-column is-detail' });
  const explorer = el('div', { class: 'explorer' }, catalogsColumn, docsColumn, catalogsResizer, resizer, detailColumn);
  const columns = {
    catalogs: { element: catalogsColumn, resizer: catalogsResizer, open: 'catalogsOpen', width: 'catalogsWidth', limits: CATALOGS_LIMITS },
    docs: { element: docsColumn, resizer, open: 'docsOpen', width: 'docsWidth', limits: DOCS_LIMITS }
  };
  const emptyPanel = el('div', { class: 'panel-inner library-empty', hidden: true });
  root.replaceChildren(message, explorer, emptyPanel);

  const catalogById = id => (id === NO_CATALOG ? NONE_CATALOG : state.catalogs.find(catalog => catalog.id === id) ?? null);
  const currentCatalog = () => catalogById(state.catalogId);
  const libraryIsEmpty = () => !state.catalogs.length && !state.uncategorized.count;
  const catalogCount = id => (id === NO_CATALOG ? state.uncategorized.count : catalogById(id)?.count ?? 0);
  const columnWidth = name => columns[name].element.getBoundingClientRect().width;

  const askPanel = createAskPanel({
    openMenu: (button, items, onPick) => openMenu(button, { type: 'callback', onPick }, items),
    confirmDelete: (title, text) => confirmDelete(title, text),
    openSource
  });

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
    if (state.layout.catalogsWidth) explorer.style.setProperty('--catalogs-width', `${state.layout.catalogsWidth}px`);
    else explorer.style.removeProperty('--catalogs-width');
  }

  function syncResizer() {
    for (const name of Object.keys(columns)) columns[name].resizer.setAttribute('aria-valuenow', String(Math.round(columnWidth(name))));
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

  const reorderToggle = (kind, label, disabled = false) => {
    const active = state.reordering === kind;
    return el('button', {
      class: active ? 'primary-button reorder-toggle is-active' : 'column-add reorder-toggle',
      id: `library-reorder-${kind}`,
      type: 'button',
      'data-action': 'toggle-reorder',
      'data-kind': kind,
      'aria-pressed': String(active),
      'aria-label': active ? false : label,
      title: active ? 'Listo' : label,
      disabled: disabled && !active
    }, active ? 'Listo' : icon('reorder'));
  };

  const reorderHandle = (kind, id, name) => el('button', {
    class: 'reorder-handle',
    id: `library-handle-${kind}-${id}`,
    type: 'button',
    'data-kind': kind,
    'data-id': id,
    'aria-label': `Mover ${name}`,
    title: `Mover ${name}`
  }, icon('grip'));

  function catalogRow(catalog) {
    if (state.reordering === 'catalog') {
      const movable = catalog.id !== NO_CATALOG;
      return el('div', { class: 'catalog-row' },
        el('div', {
          class: `catalog-link is-reorder-row${movable ? '' : ' is-fixed'}`,
          'data-reorder-id': movable ? catalog.id : false
        }, catalogIcon(catalog), el('span', {}, catalog.name), movable ? reorderHandle('catalog', catalog.id, catalog.name) : el('b', {}, String(catalogCount(catalog.id)))));
    }
    const selected = state.catalogId === catalog.id;
    const link = el('button', {
      class: `catalog-link${selected ? ' is-selected' : ''}`,
      id: `library-catalog-${catalog.id}`,
      type: 'button',
      'data-action': 'open-catalog',
      'data-id': catalog.id,
      'aria-current': selected ? 'true' : false,
      ...(catalog.id === NO_CATALOG ? {} : { 'data-reorder-id': catalog.id })
    }, catalogIcon(catalog), el('span', {}, catalog.name), el('b', {}, String(catalogCount(catalog.id))));
    return el('div', { class: 'catalog-row' }, link);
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
    catalogsColumn.classList.toggle('is-reordering', state.reordering === 'catalog');
    catalogsColumn.replaceChildren(
      el('div', { class: 'col-full' },
        el('div', { class: 'column-title' },
          el('span', {}, 'Catálogos'),
          el('span', { class: 'column-actions' },
            reorderToggle('catalog', 'Reordenar catálogos', state.catalogs.length < 2),
            el('button', { class: 'column-add', id: 'library-new-catalog', type: 'button', 'data-action': 'new-catalog', 'aria-label': 'Nuevo catálogo', title: 'Nuevo catálogo', disabled: state.reordering === 'catalog' }, icon('plus')))),
        libraryIsEmpty() ? null : catalogForm(),
        el('nav', { class: 'catalog-nav', 'aria-label': 'Catálogos', 'data-reorder-list': 'catalog' },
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

  function docRow(doc) {
    const editing = state.rowRename?.id === doc.id ? state.rowRename : null;
    if (editing) {
      return el('form', { class: `doc-row is-renaming${state.docId === doc.id ? ' is-selected' : ''}`, 'data-form': 'row-rename', 'data-id': doc.id, novalidate: true },
        el('label', { class: 'visually-hidden', for: 'library-row-rename' }, 'Título de la transcripción'),
        el('input', { id: 'library-row-rename', name: 'title', type: 'text', maxlength: 120, autocomplete: 'off', value: editing.title }),
        editing.error ? el('p', { class: 'library-form-error', role: 'alert' }, editing.error) : null,
        el('span', { class: 'doc-meta' }, docMeta(doc)));
    }
    if (state.reordering === 'doc') {
      return el('div', { class: 'doc-row is-reorder-row', 'data-reorder-id': doc.id },
        el('span', { class: 'doc-title' }, doc.title),
        el('span', { class: 'doc-meta' }, docMeta(doc)),
        reorderHandle('doc', doc.id, doc.title));
    }
    return el('button', {
      class: `doc-row${state.docId === doc.id ? ' is-selected' : ''}`,
      id: `library-doc-${doc.id}`,
      type: 'button',
      'data-action': 'open-doc',
      'data-id': doc.id
    }, el('span', { class: 'doc-title' }, doc.title), el('span', { class: 'doc-meta' }, docMeta(doc)));
  }

  function docList() {
    if (state.docs.length) {
      return el('div', { class: 'doc-list', 'data-reorder-list': 'doc' }, state.docs.map(docRow));
    }
    if (state.query.trim()) return el('div', { class: 'doc-list' }, el('p', { class: 'doc-meta' }, 'No hay coincidencias.'));
    return el('div', { class: 'doc-list' }, el('div', { class: 'empty-note' }, el('strong', {}, 'Catálogo vacío'), 'Guarda aquí una transcripción desde Transcribir audio.'));
  }

  function renderDocs() {
    renderingDocs = true;
    try {
      fillDocsColumn();
    } finally {
      renderingDocs = false;
    }
  }

  function fillDocsColumn() {
    const catalog = currentCatalog() ?? NONE_CATALOG;
    docsColumn.classList.toggle('is-reordering', state.reordering === 'doc');
    docsColumn.replaceChildren(
      el('div', { class: 'col-full' },
        el('button', { class: 'back-button pane-back', type: 'button', 'data-action': 'pane', 'data-value': 'catalogs' }, icon('back'), 'Catálogos'),
        el('div', { class: 'column-title' },
          el('span', { class: 'column-name' }, catalog.name),
          el('span', { class: 'column-actions' },
            reorderToggle('doc', 'Reordenar transcripciones', state.docs.length < 2 || Boolean(state.query.trim())))),
        el('div', { class: 'search-box' },
          icon('search'),
          el('input', { id: 'library-search', type: 'search', placeholder: `Buscar en ${catalog.name}`, 'aria-label': `Buscar en ${catalog.name}`, value: state.query, disabled: state.reordering === 'doc' })),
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
        el('h2', { id: 'library-reader-title' }, doc.title),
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
      el('div', { class: 'transcribe-player reader-player' },
        playButton, timeLabel, range, el('span', {}, clock(doc.duration_seconds)),
        el('div', { class: 'reader-downloads' },
          el('a', { class: 'secondary-button', href: api.transcriptDownloadUrl(doc.id, 'txt'), download: true }, 'Descargar TXT'),
          el('a', { class: 'secondary-button', href: api.transcriptDownloadUrl(doc.id, 'srt'), download: true }, 'Descargar SRT'))),
      note,
      box);
  }

  function chatPanel(catalog) {
    if (!catalog || catalog.id === NO_CATALOG) {
      askPanel.hide();
      return el('div', { class: 'ask' }, el('div', { class: 'empty-note' }, el('strong', {}, 'Primero asígnales un catálogo'), 'Las preguntas funcionan sobre un catálogo, así las respuestas no mezclan temas.'));
    }
    askPanel.show(catalog, catalogCount(catalog.id));
    return askPanel.element;
  }

  function renderDetail() {
    player.unmount();
    readerElements = null;
    const catalog = currentCatalog() ?? NONE_CATALOG;
    const asking = state.askEnabled && state.tab === 'ask';
    if (!asking) askPanel.hide();
    const body = asking ? chatPanel(catalog) : readerPanel();
    detailColumn.replaceChildren(...[
      el('button', { class: 'back-button pane-back', type: 'button', 'data-action': 'pane', 'data-value': 'docs' }, icon('back'), catalog.name),
      state.askEnabled
        ? el('div', { class: 'tab-row', role: 'tablist', 'aria-label': 'Contenido del catálogo' }, tabButton('text', 'text', 'Texto'), tabButton('ask', 'chat', 'Preguntar'))
        : null,
      body
    ].filter(Boolean));
    if (readerElements && state.doc) {
      player.mount(state.doc, readerElements);
      if (pendingSeek !== null && state.doc.id === state.docId) {
        player.seek(pendingSeek);
        pendingSeek = null;
      }
    }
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

  const openDocIsCurrent = () => state.doc?.id === state.docId && !docIsStale;

  async function loadDoc() {
    const token = ++docToken;
    if (!state.docId) {
      state.doc = null;
      renderDetail();
      return;
    }
    if (openDocIsCurrent()) return;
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
    docIsStale = false;
    state.renaming = false;
    renderDetail();
  }

  async function loadDocs() {
    const token = ++docsToken;
    if (state.catalogId === null) {
      state.docs = [];
      state.docId = null;
      pendingSeek = null;
      keepFocus(renderDocs);
      await loadDoc();
      return;
    }
    const data = await api.listTranscripts(state.catalogId, state.query);
    if (token !== docsToken) return;
    state.docs = data.transcripts;
    const listed = state.docs.find(doc => doc.id === state.doc?.id);
    if (listed) docIsStale = listed.text_revision !== state.doc.text_revision;
    if (!state.query.trim() && !state.docs.some(doc => doc.id === state.docId)) {
      state.docId = state.docs[0]?.id ?? null;
      pendingSeek = null;
    }
    keepFocus(renderDocs);
    await loadDoc();
  }

  async function reload() {
    const data = await api.fetchLibrary();
    state.catalogs = data.catalogs;
    state.uncategorized = data.uncategorized;
    state.askEnabled = data.ask_enabled === true;
    if (!state.askEnabled) state.tab = 'text';
    if (!currentCatalog() || state.catalogId === null) {
      state.catalogId = state.catalogs[0]?.id ?? (state.uncategorized.count ? NO_CATALOG : null);
    }
    renderAll();
    await loadDocs();
  }

  function selectCatalog(id) {
    state.catalogId = id;
    state.docId = null;
    pendingSeek = null;
    state.doc = null;
    state.query = '';
    state.pane = 'docs';
    state.catalogForm = null;
    state.renaming = false;
    state.rowRename = null;
    const wasReordering = state.reordering;
    state.reordering = null;
    reorderDrag.cancel();
    applyLayout();
    keepFocus(renderCatalogs);
    if (wasReordering) renderDocs();
  }

  function toggleColumn(column) {
    const key = column === 'catalogs' ? 'catalogsOpen' : 'docsOpen';
    state.layout[key] = !state.layout[key];
    applyLayout();
    saveLayout();
    document.getElementById(`library-toggle-${column}-${state.layout[key] ? 'close' : 'open'}`)?.focus({ preventScroll: true });
  }

  function resizeColumn(name, width) {
    const column = columns[name];
    const outcome = resizeOutcome(width, column.limits);
    if (outcome.open) state.layout[column.width] = outcome.width;
    if (outcome.open !== state.layout[column.open]) {
      state.layout[column.open] = outcome.open;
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
    const column = columns[drag.column];
    if (!state.layout[column.open]) state.layout[column.width] = drag.restoreWidth;
    else if (performance.now() >= drag.snapUntil) state.layout[column.width] = Math.round(columnWidth(drag.column));
    drag = null;
    applyLayout();
    saveLayout();
  }

  function openMenu(button, target, items) {
    if (menu.matches(':popover-open')) menu.hidePopover();
    menuTarget = target;
    menuAnchor = button;
    menu.replaceChildren(...items.map(item => el('button', {
      class: `library-menu-item${item.danger ? ' is-danger' : ''}`,
      type: 'button',
      ...(typeof item.checked === 'boolean'
        ? { role: 'menuitemradio', 'aria-checked': String(item.checked) }
        : { role: 'menuitem' }),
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
      pendingSeek = null;
      state.doc = null;
    } else if (state.doc?.catalog_id === id) {
      state.doc.catalog_id = null;
    }
    await reload();
    renderDetail();
  }

  async function openDoc(id) {
    pendingSeek = null;
    state.docId = id;
    state.tab = 'text';
    state.pane = 'detail';
    applyLayout();
    keepFocus(renderDocs);
    if (openDocIsCurrent()) {
      docToken += 1;
      renderDetail();
    } else await loadDoc();
  }

  async function moveDoc(id, catalogId) {
    const from = state.catalogId === NO_CATALOG ? null : state.catalogId;
    if (from === catalogId) return;
    await api.updateTranscript(id, { catalog_id: catalogId });
    if (state.doc?.id === id) state.doc.catalog_id = catalogId;
    state.catalogId = catalogId ?? NO_CATALOG;
    state.docId = id;
    state.query = '';
    pendingSeek = null;
    await reload();
    if (state.doc?.id === id) renderDetail();
  }

  async function reorderCatalogs(from, to) {
    if (from === to || from < 0 || to < 0 || from >= state.catalogs.length || to >= state.catalogs.length) return;
    state.catalogs = moveItem(state.catalogs, from, to);
    keepFocus(renderCatalogs);
    const ids = state.catalogs.map(catalog => catalog.id);
    await queueReorder('catalog', () => api.reorderCatalogs(ids));
  }

  async function reorderDocs(from, to) {
    if (from === to || from < 0 || to < 0 || from >= state.docs.length || to >= state.docs.length || state.query.trim()) return;
    const catalogId = state.catalogId;
    state.docs = moveItem(state.docs, from, to);
    keepFocus(renderDocs);
    const ids = state.docs.map(doc => doc.id);
    await queueReorder(`doc:${catalogId}`, () => api.reorderTranscripts(catalogId, ids));
  }

  const reorderQueues = new Map();

  function queueReorder(key, send) {
    const queue = reorderQueues.get(key) ?? { pending: null, running: null };
    reorderQueues.set(key, queue);
    queue.pending = send;
    queue.running ??= drainReorderQueue(key, queue);
    return queue.running;
  }

  async function drainReorderQueue(key, queue) {
    let failure = null;
    while (queue.pending) {
      const send = queue.pending;
      queue.pending = null;
      try {
        await send();
      } catch (error) {
        failure ??= error;
      }
    }
    queue.running = null;
    reorderQueues.delete(key);
    if (!failure) return;
    await reload();
    throw failure;
  }

  const docMenuItems = [
    { action: 'move', label: 'Mover a catálogo…' },
    { action: 'rename', label: 'Renombrar' },
    { action: 'delete', label: 'Eliminar', danger: true }
  ];

  function openDocMenu(row) {
    if (menu.matches(':popover-open') && menuTarget?.type === 'doc' && menuTarget.id === row.dataset.id) return;
    openMenu(row, { type: 'doc', id: row.dataset.id, from: 'row' }, docMenuItems);
  }

  const catalogMenuItems = [
    { action: 'edit', label: 'Editar' },
    { action: 'delete', label: 'Eliminar', danger: true }
  ];

  function openCatalogMenu(link) {
    if (menu.matches(':popover-open') && menuTarget?.type === 'catalog' && menuTarget.id === link.dataset.id) return;
    openMenu(link, { type: 'catalog', id: link.dataset.id }, catalogMenuItems);
  }

  async function removeDoc(id) {
    const title = state.doc?.id === id ? state.doc.title : state.docs.find(doc => doc.id === id)?.title;
    if (!title) return;
    const accepted = await confirmDelete(`Eliminar ${title}`, 'Se borrarán el texto y el audio. No se puede deshacer.');
    if (!accepted) return;
    const open = state.doc?.id === id;
    if (open) player.release();
    try {
      await api.deleteTranscript(id);
    } catch (error) {
      if (open) renderDetail();
      throw error;
    }
    if (state.docId === id) {
      state.docId = null;
      pendingSeek = null;
      state.doc = null;
    }
    await reload();
  }

  function startRowRename(id) {
    const doc = state.docs.find(entry => entry.id === id);
    if (!doc) return;
    state.rowRename = { id, title: doc.title, error: '', saving: false };
    renderDocs();
    const input = document.getElementById('library-row-rename');
    input?.focus();
    input?.select();
  }

  function cancelRowRename() {
    const id = state.rowRename?.id;
    state.rowRename = null;
    renderDocs();
    document.getElementById(`library-doc-${id}`)?.focus();
  }

  function replaceRowForm(id) {
    const doc = state.docs.find(entry => entry.id === id);
    const form = root.querySelector('[data-form="row-rename"]');
    if (!doc || !form) return;
    renderingDocs = true;
    try {
      form.replaceWith(docRow(doc));
    } finally {
      renderingDocs = false;
    }
  }

  async function commitRowRename({ fromBlur = false } = {}) {
    const current = state.rowRename;
    if (!current || current.saving) return;
    const input = document.getElementById('library-row-rename');
    const title = String(input?.value ?? '').trim();
    const original = state.docs.find(doc => doc.id === current.id)?.title;
    current.title = input?.value ?? current.title;
    if (title === original || (fromBlur && !title)) {
      if (fromBlur) {
        state.rowRename = null;
        replaceRowForm(current.id);
      } else {
        cancelRowRename();
      }
      return;
    }
    const fail = text => {
      current.error = text;
      if (fromBlur) {
        current.saving = false;
        replaceRowForm(current.id);
        return;
      }
      renderDocs();
      document.getElementById('library-row-rename')?.focus();
      current.saving = false;
    };
    current.saving = true;
    if (!title) {
      fail('Escribe un título.');
      return;
    }
    let updated;
    try {
      updated = await api.updateTranscript(current.id, { title });
    } catch (error) {
      if (state.rowRename === current) fail(error?.message || 'No se pudo renombrar.');
      else throw error;
      return;
    }
    if (state.doc?.id === current.id) {
      state.doc.title = updated.title;
      const heading = document.getElementById('library-reader-title');
      if (heading) heading.textContent = updated.title;
      document.getElementById('library-doc-more')?.setAttribute('aria-label', `Opciones de ${updated.title}`);
    }
    if (state.rowRename === current) state.rowRename = null;
    await loadDocs();
    if (!fromBlur) document.getElementById(`library-doc-${current.id}`)?.focus();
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

  function openSource(transcriptId, start) {
    run(async () => {
      state.docId = transcriptId;
      state.tab = 'text';
      state.pane = 'detail';
      pendingSeek = start;
      applyLayout();
      keepFocus(renderDocs);
      if (openDocIsCurrent()) {
        docToken += 1;
        renderDetail();
      } else {
        try {
          await loadDoc();
        } catch (error) {
          pendingSeek = null;
          throw error;
        }
      }
    });
  }

  const actions = {
    'toggle-column': button => toggleColumn(button.dataset.column),
    'toggle-reorder': button => {
      const kind = button.dataset.kind;
      state.reordering = state.reordering === kind ? null : kind;
      state.rowRename = null;
      reorderDrag.cancel();
      if (menu.matches(':popover-open')) menu.hidePopover();
      renderAll();
      document.getElementById(`library-reorder-${kind}`)?.focus();
    },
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
    'open-doc': button => run(() => openDoc(button.dataset.id)),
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
    'doc-menu': button => openMenu(button, { type: 'doc', id: state.doc?.id, from: 'reader' }, docMenuItems),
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
    if (target.type === 'callback') {
      target.onPick(item.dataset.menuAction);
      return;
    }
    if (target.type === 'catalog' && item.dataset.menuAction === 'edit') {
      const catalog = catalogById(target.id);
      state.catalogForm = { mode: 'edit', id: catalog.id, name: catalog.name, icon: catalog.icon, error: '' };
      renderAll();
      document.getElementById('library-catalog-name')?.focus();
    } else if (target.type === 'catalog') {
      run(() => removeCatalog(target.id));
    } else if (target.type === 'move') {
      const id = item.dataset.menuAction.slice(5);
      run(() => moveDoc(target.id, id === NO_CATALOG ? null : id));
    } else if (item.dataset.menuAction === 'move') {
      const anchor = menuAnchor?.isConnected
        ? menuAnchor
        : document.getElementById('library-doc-more') ?? document.getElementById(`library-doc-${target.id}`) ?? root;
      openMenu(anchor, { type: 'move', id: target.id }, moveTargets(state.catalogs, state.catalogId).map(entry => ({
        action: `move:${entry.id}`,
        label: entry.name,
        checked: entry.current
      })));
    } else if (item.dataset.menuAction === 'rename' && target.from === 'row') {
      startRowRename(target.id);
    } else if (item.dataset.menuAction === 'rename') {
      run(async () => {
        if (state.doc?.id !== target.id || state.pane !== 'detail' || state.tab !== 'text') await openDoc(target.id);
        if (state.doc?.id !== target.id) return;
        state.renaming = true;
        state.renameError = '';
        renderDetail();
        const input = document.getElementById('library-rename');
        input?.focus();
        input?.select();
      });
    } else if (target.from === 'row') {
      run(() => removeDoc(target.id));
    } else {
      run(async () => {
        if (state.doc?.id !== target.id || state.pane !== 'detail' || state.tab !== 'text') await openDoc(target.id);
        if (state.doc?.id !== target.id) return;
        await removeDoc(target.id);
      });
    }
  });

  const LONG_PRESS_MS = 500;
  const PRESS_TOLERANCE = 10;
  let press = null;

  const menuEntry = node => {
    if (state.reordering) return null;
    const row = node.closest('button.doc-row');
    if (row) return { element: row, open: openDocMenu };
    const link = node.closest('.catalog-link');
    if (link && link.dataset.id !== NO_CATALOG) return { element: link, open: openCatalogMenu };
    return null;
  };

  root.addEventListener('contextmenu', event => {
    const entry = menuEntry(event.target);
    if (!entry) return;
    event.preventDefault();
    entry.open(entry.element);
  });
  const reorderDrag = createReorderDrag({
    root,
    onDrop: (kind, from, to) => run(async () => {
      if (kind === 'catalog') await reorderCatalogs(from, to);
      else await reorderDocs(from, to);
      const moved = (kind === 'catalog' ? state.catalogs : state.docs)[to];
      document.getElementById(`library-handle-${kind}-${moved?.id}`)?.focus({ preventScroll: true });
    })
  });
  const DOC_DRAG_TYPE = 'application/x-irk-transcript';
  const CATALOG_DRAG_TYPE = 'application/x-irk-catalog';
  let dragging = null;
  const dropTarget = event => (event.dataTransfer?.types.includes(DOC_DRAG_TYPE)
    ? event.target.closest?.('.catalog-link:not([aria-current="true"]), .rail-button[data-action="open-catalog"]:not(.is-selected)')
    : null);
  const clearDropTargets = () => root.querySelectorAll('.is-drop-target, .is-drop-before, .is-drop-after')
    .forEach(node => node.classList.remove('is-drop-target', 'is-drop-before', 'is-drop-after'));
  function reorderSlot(event) {
    if (!dragging) return null;
    if (dragging.kind === 'doc' && (state.query.trim() || state.catalogId !== dragging.catalogId)) return null;
    const row = event.target.closest?.(dragging.kind === 'catalog' ? '.catalog-link[data-reorder-id]' : 'button.doc-row');
    if (!row) return null;
    const list = dragging.kind === 'catalog' ? state.catalogs : state.docs;
    const index = list.findIndex(item => item.id === (row.dataset.reorderId ?? row.dataset.id));
    const from = list.findIndex(item => item.id === dragging.id);
    if (index === -1 || from === -1) return null;
    const rect = row.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    return { row, after, from, slot: index + (after ? 1 : 0) };
  }
  root.addEventListener('dragstart', event => {
    if (state.reordering) return;
    const row = event.target.closest?.('button.doc-row');
    const link = event.target.closest?.('.catalog-link[data-reorder-id]');
    if (row) {
      dragging = { kind: 'doc', id: row.dataset.id, catalogId: state.catalogId };
      event.dataTransfer.setData(DOC_DRAG_TYPE, row.dataset.id);
      explorer.classList.add('is-dragging-doc');
    } else if (link) {
      dragging = { kind: 'catalog', id: link.dataset.id };
      event.dataTransfer.setData(CATALOG_DRAG_TYPE, link.dataset.id);
    } else return;
    event.dataTransfer.effectAllowed = 'move';
  });
  root.addEventListener('dragend', () => {
    dragging = null;
    explorer.classList.remove('is-dragging-doc');
    clearDropTargets();
  });
  root.addEventListener('dragover', event => {
    const target = dropTarget(event);
    const slot = target ? null : reorderSlot(event);
    if (!target && !slot) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (slot && (slot.slot === slot.from || slot.slot === slot.from + 1)) {
      clearDropTargets();
      return;
    }
    const marker = target ? 'is-drop-target' : slot.after ? 'is-drop-after' : 'is-drop-before';
    const node = target ?? slot.row;
    if (node.classList.contains(marker)) return;
    clearDropTargets();
    node.classList.add(marker);
  });
  root.addEventListener('dragleave', event => {
    const node = event.target.closest?.('.is-drop-target, .is-drop-before, .is-drop-after');
    if (node && !node.contains(event.relatedTarget)) node.classList.remove('is-drop-target', 'is-drop-before', 'is-drop-after');
  });
  root.addEventListener('drop', event => {
    const target = dropTarget(event);
    const slot = target ? null : reorderSlot(event);
    if (!target && !slot) return;
    event.preventDefault();
    const current = dragging;
    dragging = null;
    clearDropTargets();
    explorer.classList.remove('is-dragging-doc');
    if (target) {
      const id = event.dataTransfer.getData(DOC_DRAG_TYPE);
      const catalogId = target.dataset.id === NO_CATALOG ? null : target.dataset.id;
      run(() => moveDoc(id, catalogId));
      return;
    }
    const to = targetIndex(slot.from, slot.slot);
    run(() => (current.kind === 'catalog' ? reorderCatalogs(slot.from, to) : reorderDocs(slot.from, to)));
  });
  root.addEventListener('pointerdown', event => {
    const docRowButton = event.target.closest('button.doc-row');
    if (docRowButton) docRowButton.draggable = event.pointerType === 'mouse';
    const catalogLink = event.target.closest('.catalog-link[data-reorder-id]');
    if (catalogLink) catalogLink.draggable = event.pointerType === 'mouse' && !state.reordering;
    const entry = menuEntry(event.target);
    if (!entry || event.pointerType !== 'touch') return;
    clearTimeout(press?.timer);
    press = { x: event.clientX, y: event.clientY, fired: false };
    press.timer = setTimeout(() => {
      press.fired = true;
      entry.open(entry.element);
    }, LONG_PRESS_MS);
  });
  root.addEventListener('pointermove', event => {
    if (press && !press.fired && Math.hypot(event.clientX - press.x, event.clientY - press.y) > PRESS_TOLERANCE) {
      clearTimeout(press.timer);
      press = null;
    }
  });
  for (const type of ['pointerup', 'pointercancel']) {
    root.addEventListener(type, () => {
      clearTimeout(press?.timer);
      if (press?.fired) setTimeout(() => { press = null; }, 0);
      else press = null;
    });
  }
  root.addEventListener('click', event => {
    if (!press?.fired) return;
    press = null;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  root.addEventListener('submit', event => {
    event.preventDefault();
    const kind = event.target.dataset.form;
    if (kind === 'catalog') run(() => submitCatalog(event.target));
    if (kind === 'rename') run(() => submitRename(event.target));
    if (kind === 'row-rename') run(commitRowRename);
  });

  root.addEventListener('focusout', event => {
    if (renderingDocs) return;
    if (event.target.id === 'library-row-rename' && document.hasFocus()) run(() => commitRowRename({ fromBlur: true }));
  });

  root.addEventListener('input', event => {
    if (event.target.id === 'library-catalog-name' && state.catalogForm) state.catalogForm.name = event.target.value;
    if (event.target.id === 'library-row-rename' && state.rowRename) state.rowRename.title = event.target.value;
    if (event.target.id !== 'library-search') return;
    state.query = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => run(loadDocs), SEARCH_DELAY_MS);
  });

  root.addEventListener('keydown', event => {
    if (state.reordering && event.key === 'Escape' && !menu.matches(':popover-open') && !event.target.closest?.('form[data-form="catalog"], input, textarea, [contenteditable="true"]')) {
      event.preventDefault();
      const kind = state.reordering;
      state.reordering = null;
      reorderDrag.cancel();
      renderAll();
      document.getElementById(`library-reorder-${kind}`)?.focus();
      return;
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.target.classList?.contains('reorder-handle')) {
      event.preventDefault();
      const kind = event.target.dataset.kind;
      const id = event.target.dataset.id;
      const items = kind === 'catalog' ? state.catalogs : state.docs;
      const from = items.findIndex(item => item.id === id);
      const to = from + (event.key === 'ArrowUp' ? -1 : 1);
      if (from === -1 || to < 0 || to >= items.length) return;
      run(async () => {
        await (kind === 'catalog' ? reorderCatalogs(from, to) : reorderDocs(from, to));
        document.getElementById(`library-handle-${kind}-${id}`)?.focus();
      });
      return;
    }
    if (event.key === 'Escape' && event.target.id === 'library-row-rename') {
      event.preventDefault();
      cancelRowRename();
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const name = Object.keys(columns).find(key => columns[key].resizer === event.target);
    if (!name) return;
    event.preventDefault();
    const column = columns[name];
    const step = event.key === 'ArrowLeft' ? -DOCS_KEY_STEP : DOCS_KEY_STEP;
    resizeColumn(name, keyboardDocsWidth({ open: state.layout[column.open], width: columnWidth(name), step, limits: column.limits }));
    saveLayout();
  });

  for (const [name, column] of Object.entries(columns)) {
    column.resizer.addEventListener('pointerdown', event => {
      event.preventDefault();
      column.resizer.focus({ preventScroll: true });
      column.resizer.setPointerCapture(event.pointerId);
      drag = { column: name, startX: event.clientX, startWidth: columnWidth(name), restoreWidth: state.layout[column.width], snapUntil: 0 };
      explorer.classList.add('is-resizing');
    });
    column.resizer.addEventListener('pointermove', event => {
      if (!drag || drag.column !== name) return;
      explorer.classList.toggle('is-resizing', performance.now() >= drag.snapUntil);
      resizeColumn(name, drag.startWidth + event.clientX - drag.startX);
    });
    column.resizer.addEventListener('pointerup', endDrag);
    column.resizer.addEventListener('pointercancel', endDrag);
  }
  const syncAfterTransition = event => {
    if (event.target === explorer && Object.keys(columns).some(name => columnWidth(name) > 0)) syncResizer();
  };
  explorer.addEventListener('transitionend', syncAfterTransition);
  explorer.addEventListener('transitioncancel', syncAfterTransition);

  applyLayout();

  return {
    show() {
      docsToken += 1;
      docToken += 1;
      docIsStale = true;
      return run(reload);
    },
    hide() {
      iconPicker.close();
      askPanel.hide();
      player.pause();
    },
    open({ catalogId, transcriptId }) {
      state.catalogId = catalogId ?? NO_CATALOG;
      state.docId = transcriptId;
      pendingSeek = null;
      state.doc = null;
      state.query = '';
      state.tab = 'text';
      state.pane = 'detail';
      state.catalogForm = null;
      state.reordering = null;
      reorderDrag.cancel();
      return run(reload);
    }
  };
}
