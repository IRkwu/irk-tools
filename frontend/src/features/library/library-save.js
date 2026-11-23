import { createCatalog, fetchLibrary, saveTranscript } from './library-api.js';
import { el } from '../../shared/dom.js';
import { NO_CATALOG } from './library-logic.js';

const NEW_CATALOG = '__new';
const NO_CATALOG_NAME = 'Sin catálogo';
const CATALOG_NOT_FOUND = 'No se encontró.';
const INVALID_DATA = 'Revisa los datos.';
const LOAD_ERROR = 'No se pudo abrir la biblioteca.';

export function createLibrarySave({ onOpen }) {
  const byId = id => document.getElementById(id);
  const root = byId('library-save');
  const form = byId('library-save-form');
  const select = byId('library-save-catalog');
  const nameInput = byId('library-save-name');
  const submit = byId('library-save-submit');
  const error = byId('library-save-error');
  const done = byId('library-save-done');
  const label = byId('library-save-label');
  const openButton = byId('library-save-open');

  let jobId = null;
  let saved = null;
  let busy = false;
  let catalogs = [];
  let catalogsReady = false;
  let catalogRequest = 0;

  function sync() {
    form.hidden = Boolean(saved);
    done.hidden = !saved;
    if (saved) label.textContent = saved.catalogName ? `Guardada en ${saved.catalogName}` : 'Guardada';
    nameInput.hidden = select.value !== NEW_CATALOG;
    submit.disabled = busy || !catalogsReady;
    select.disabled = busy;
    nameInput.disabled = busy;
  }

  function renderOptions(preferred) {
    select.replaceChildren(
      ...catalogs.map(catalog => el('option', { value: catalog.id }, catalog.name)),
      el('option', { value: NO_CATALOG }, NO_CATALOG_NAME),
      el('option', { value: NEW_CATALOG }, 'Nuevo catálogo…')
    );
    const available = [...select.options].some(option => option.value === preferred);
    select.value = available ? preferred : catalogs[0]?.id ?? NO_CATALOG;
  }

  async function refreshCatalogs({ preferred = null, silent = false } = {}) {
    const request = ++catalogRequest;
    const requestedJob = jobId;
    const isCurrent = () => request === catalogRequest && requestedJob === jobId;
    try {
      const data = await fetchLibrary();
      if (!isCurrent()) return;
      if (!Array.isArray(data?.catalogs)) throw new Error(LOAD_ERROR);
      const previous = preferred ?? select.value;
      catalogs = data.catalogs;
      if (!catalogsReady) error.textContent = '';
      catalogsReady = true;
      renderOptions(previous);
    } catch (failure) {
      if (!isCurrent() || silent) return;
      catalogsReady = false;
      error.textContent = failure?.message || LOAD_ERROR;
    }
    sync();
  }

  async function targetCatalogId(savingJob) {
    if (select.value === NO_CATALOG) return null;
    if (select.value !== NEW_CATALOG) return select.value;
    const name = nameInput.value.trim();
    if (!name) throw new Error('Escribe un nombre para el catálogo.');
    const created = await createCatalog(name, 'folder');
    if (jobId === savingJob) {
      nameInput.value = '';
      catalogs = [...catalogs, created];
      renderOptions(created.id);
      await refreshCatalogs({ preferred: created.id, silent: true });
    }
    return created.id;
  }

  async function catalogNameFor(catalogId) {
    if (catalogId === null) return NO_CATALOG_NAME;
    const findName = () => catalogs.find(catalog => catalog.id === catalogId)?.name ?? null;
    if (findName() === null) await refreshCatalogs({ silent: true });
    return findName();
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !jobId || !catalogsReady) return;
    const savingJob = jobId;
    busy = true;
    error.textContent = '';
    sync();
    try {
      const transcript = await saveTranscript(savingJob, await targetCatalogId(savingJob));
      if (jobId === savingJob) {
        const catalogId = transcript.catalog_id ?? null;
        const catalogName = await catalogNameFor(catalogId);
        if (jobId === savingJob) saved = { transcriptId: transcript.id, catalogId, catalogName };
      }
    } catch (failure) {
      if (jobId === savingJob) {
        if (failure?.status === 404 && failure.message === CATALOG_NOT_FOUND) {
          error.textContent = INVALID_DATA;
          await refreshCatalogs();
        } else {
          error.textContent = failure?.message || 'No se pudo guardar la transcripción.';
        }
      }
    } finally {
      busy = false;
      sync();
    }
  });

  select.addEventListener('change', () => {
    sync();
    if (select.value === NEW_CATALOG) nameInput.focus();
  });

  openButton.addEventListener('click', () => {
    if (saved) onOpen({ catalogId: saved.catalogId, transcriptId: saved.transcriptId });
  });

  return {
    render(nextJobId) {
      const wasHidden = root.hidden;
      const changed = Boolean(nextJobId) && nextJobId !== jobId;
      root.hidden = !nextJobId;
      if (changed) {
        jobId = nextJobId;
        saved = null;
        catalogsReady = false;
        error.textContent = '';
        nameInput.value = '';
        sync();
      }
      if (nextJobId && !saved && (changed || wasHidden)) refreshCatalogs();
    },
    refresh() {
      if (jobId && !saved && !busy && !root.hidden) return refreshCatalogs();
      return Promise.resolve();
    }
  };
}
