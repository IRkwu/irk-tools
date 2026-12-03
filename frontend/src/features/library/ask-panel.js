import * as api from './library-api.js';
import {
  ASK_SUGGESTIONS,
  NEW_CONVERSATION_TITLE,
  answerParts,
  askScope,
  askProgress,
  askStatus,
  citedSources,
  estimateSeconds,
  pendingText,
  scopeNote,
  sourceTime,
  threadMeta,
  threadRowMeta
} from './ask-logic.js';
import { plural } from './library-logic.js';
import { el, icon } from '../../shared/dom.js';

const STATUS_POLL_MS = 5000;
const PROGRESS_POLL_MS = 2000;
const SVG_NS = 'http://www.w3.org/2000/svg';
const RING_RADIUS = 11;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const STOPPED_NOTE = 'Respuesta detenida.';
const READY_NOTE = 'Respuesta lista.';
const LATE_SAVE_MS = 1500;
const INTERRUPTED_MESSAGE = 'La respuesta se interrumpió. Vuelve a intentar.';

function svgNode(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function progressRing({ percent, paused }) {
  const label = svgNode('text', { x: 14, y: 14 });
  label.textContent = paused ? 'II' : String(percent);
  const svg = svgNode('svg', { class: 'progress-ring', viewBox: '0 0 28 28', 'aria-hidden': 'true' });
  svg.append(
    svgNode('circle', { class: 'ring-track', cx: 14, cy: 14, r: RING_RADIUS }),
    svgNode('circle', {
      class: 'ring-value',
      cx: 14,
      cy: 14,
      r: RING_RADIUS,
      'stroke-dasharray': RING_LENGTH,
      'stroke-dashoffset': RING_LENGTH * (1 - percent / 100)
    }),
    label
  );
  return el('span', {
    class: 'ring-box',
    role: 'progressbar',
    'aria-label': 'Preparación de la transcripción',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-valuenow': String(percent),
    'aria-valuetext': paused ? `${percent} %, en pausa` : null
  }, svg);
}

export function createAskPanel({ openMenu, confirmDelete, openSource }) {
  const element = el('div', { class: 'ask' });
  const state = {
    catalog: null,
    total: 0,
    status: null,
    conversations: [],
    conversation: null,
    menuOpen: false,
    renaming: false,
    renameError: '',
    draft: '',
    pending: null,
    error: ''
  };
  let loadToken = 0;
  let controller = null;
  let pollTimer = 0;
  let progressFirst = null;
  let progressSeconds = null;

  function trackProgress(progress) {
    if (!progress || progress.paused) {
      progressFirst = null;
      progressSeconds = null;
      return;
    }
    const sample = { title: `${progress.stage ?? 'index'}:${progress.title}`, percent: progress.percent, at: Date.now() };
    if (!progressFirst || progressFirst.title !== sample.title || sample.percent < progressFirst.percent) progressFirst = sample;
    progressSeconds = estimateSeconds(progressFirst, sample);
  }
  let logBox = null;
  let visible = false;
  const announcer = el('p', { class: 'visually-hidden', 'aria-live': 'polite' });

  const currentSummary = () => state.conversations.find(item => item.id === state.conversation?.id) ?? null;

  const sourceAttributes = source => ({
    type: 'button',
    'data-ask-action': 'source',
    'data-transcript': source.transcript_id,
    'data-start': source.start_s
  });

  function citeButton(n, sources) {
    const source = sources.find(item => item.n === n);
    if (!source) return `[${n}]`;
    return el('button', { class: 'cite', ...sourceAttributes(source), 'aria-label': `Fuente ${n}: ${source.title}, ${sourceTime(source)}` }, String(n));
  }

  function momentButton(part, sources) {
    const source = sources.find(item => item.n === part.n);
    return el('button', {
      class: 'moment',
      ...sourceAttributes({ ...source, start_s: part.start }),
      'aria-label': `Ir al minuto ${part.moment} de ${source.title}`
    }, part.moment);
  }

  function partNode(part, sources) {
    if (part.cite) return citeButton(part.cite, sources);
    if (part.moment) return momentButton(part, sources);
    return part.text;
  }

  function sourcesNode(list) {
    if (!list.length) return null;
    return el('div', { class: 'msg-sources' },
      el('small', {}, 'Fuentes'),
      list.map(source => el('button', { class: 'source-row', ...sourceAttributes(source) },
        el('span', { class: 'cite' }, String(source.n)),
        el('span', {}, source.title),
        el('em', {}, sourceTime(source)))));
  }

  function answerNode(text, sources, { streaming = false, stopped = false, scope = null } = {}) {
    const numbers = new Set(sources.map(source => source.n));
    const parts = answerParts(text, numbers).map(part => partNode(part, sources));
    const note = streaming ? null : scopeNote(scope);
    return el('div', { class: 'msg is-answer' },
      el('p', {}, parts, streaming ? el('span', { class: 'caret', 'aria-hidden': 'true' }) : null),
      stopped ? el('p', { class: 'msg-note' }, STOPPED_NOTE) : null,
      note ? el('p', { class: 'msg-note' }, note) : null,
      streaming ? null : sourcesNode(sources));
  }

  function messageNode(message) {
    if (message.role === 'user') return el('div', { class: 'msg is-user' }, el('p', {}, message.text));
    return answerNode(message.text, message.sources, { stopped: message.stopped, scope: message.scope ?? null });
  }

  function emptyLog() {
    const catalog = state.catalog;
    return el('div', { class: 'ask-empty' },
      el('span', { class: `cat-icon is-large tone-${catalog.tone}` }, icon(catalog.icon)),
      el('h3', {}, `Pregúntale a ${catalog.name}`),
      el('p', {}, 'Las respuestas salen solo de las transcripciones de este catálogo, con enlaces al momento exacto del audio.'),
      el('div', { class: 'suggestions' }, ASK_SUGGESTIONS.map(text => el('button', { type: 'button', 'data-ask-action': 'suggest', 'data-text': text }, text))));
  }

  function logChildren() {
    const nodes = (state.conversation?.messages ?? []).map(messageNode);
    const pending = state.pending;
    if (pending) {
      nodes.push(el('div', { class: 'msg is-user' }, el('p', {}, pending.question)));
      nodes.push(pending.text
        ? answerNode(pending.text, pending.sources, { streaming: true })
        : el('div', { class: 'msg-pending' }, el('span', { class: 'status-dot', 'aria-hidden': 'true' }), pendingText(pending, state.catalog.name)));
    }
    return nodes.length ? nodes : [emptyLog()];
  }

  function renderLog() {
    if (!logBox) return;
    const atBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 40;
    logBox.replaceChildren(...logChildren());
    if (atBottom) logBox.scrollTop = logBox.scrollHeight;
  }

  function statusLine() {
    const progress = askProgress(state.status, progressSeconds);
    if (progress) {
      return el('div', { class: `ask-status is-idle is-progress${progress.paused ? ' is-paused' : ''}` },
        progressRing(progress),
        el('span', { class: 'ask-status-lines' }, el('span', {}, progress.text), el('small', {}, progress.detail)));
    }
    const info = askStatus(state.status);
    return el('div', { class: `ask-status is-${info.tone}` },
      el('span', { class: 'status-dot', 'aria-hidden': 'true' }),
      el('span', {}, info.model ? el('b', {}, info.model) : null, info.text));
  }

  function threadMenu() {
    return el('div', { class: 'thread-menu', id: 'library-thread-menu', role: 'listbox', 'aria-label': 'Conversaciones' },
      state.conversations.map(item => {
        const selected = item.id === state.conversation?.id;
        return el('button', {
          class: `thread-row${selected ? ' is-selected' : ''}`,
          type: 'button',
          role: 'option',
          'aria-selected': String(selected),
          'data-ask-action': 'open-thread',
          'data-id': item.id
        }, el('b', {}, item.title), el('span', {}, threadRowMeta(item)));
      }));
  }

  function bar() {
    const summary = currentSummary();
    if (state.renaming && summary) {
      return el('div', { class: 'ask-bar is-renaming' },
        el('form', { class: 'rename-form', 'data-ask-form': 'rename', novalidate: true },
          el('label', { class: 'visually-hidden', for: 'library-thread-rename' }, 'Título de la conversación'),
          el('input', { id: 'library-thread-rename', name: 'title', type: 'text', maxlength: 120, autocomplete: 'off', value: summary.title }),
          el('button', { class: 'primary-button', type: 'submit' }, 'Guardar'),
          el('button', { class: 'text-button', type: 'button', 'data-ask-action': 'cancel-rename' }, 'Cancelar')),
        state.renameError ? el('p', { class: 'library-form-error', role: 'alert' }, state.renameError) : null);
    }
    const total = state.conversations.length;
    const busy = Boolean(state.pending);
    const meta = summary
      ? threadMeta(summary, total)
      : total ? plural(total, 'conversación', 'conversaciones') : 'Sin conversaciones guardadas';
    return el('div', { class: 'ask-bar' },
      el('div', { class: 'thread-picker' },
        el('button', {
          class: 'thread-button',
          id: 'library-thread-button',
          type: 'button',
          'data-ask-action': 'toggle-threads',
          'aria-haspopup': 'listbox',
          'aria-expanded': String(state.menuOpen),
          disabled: !total || busy
        }, el('span', {}, el('span', { class: 'thread-name' }, summary?.title ?? NEW_CONVERSATION_TITLE), el('small', {}, meta)), icon('chevron')),
        state.menuOpen ? threadMenu() : null),
      el('button', { class: 'secondary-button new-thread', id: 'library-new-thread', type: 'button', 'data-ask-action': 'new-thread', disabled: busy, 'aria-label': 'Nueva conversación' }, icon('plus'), el('span', {}, 'Nueva')),
      summary ? el('button', {
        class: 'catalog-more',
        id: 'library-thread-more',
        type: 'button',
        'data-ask-action': 'thread-menu',
        'aria-haspopup': 'menu',
        'aria-label': `Opciones de ${summary.title}`,
        title: 'Opciones',
        disabled: busy
      }, icon('more')) : null);
  }

  function composerBlocked() {
    return askStatus(state.status).tone === 'off' || Boolean(state.status && !state.status.ready);
  }

  function composer() {
    const blocked = composerBlocked();
    const input = el('textarea', {
      id: 'library-ask',
      name: 'question',
      rows: 1,
      maxlength: 2000,
      placeholder: `Pregunta sobre ${state.catalog.name}…`,
      'aria-label': `Pregunta sobre ${state.catalog.name}`,
      disabled: Boolean(state.pending) || blocked
    }, state.draft);
    const button = state.pending
      ? el('button', { class: 'secondary-button', type: 'button', 'data-ask-action': 'stop' }, 'Detener')
      : el('button', { class: 'primary-button', type: 'submit', disabled: blocked }, 'Preguntar');
    return el('form', { class: 'ask-composer', 'data-ask-form': 'ask' }, input, button);
  }

  function render() {
    if (!state.catalog) {
      element.replaceChildren();
      return;
    }
    logBox = el('div', { class: 'ask-log', id: 'library-ask-log' });
    if (announcer.parentNode !== element) element.append(announcer);
    for (const child of [...element.children]) if (child !== announcer) child.remove();
    announcer.before(...[
      bar(),
      statusLine(),
      logBox,
      state.error ? el('p', { class: 'library-form-error', role: 'alert' }, state.error) : null,
      composer(),
      el('p', { class: 'ask-scope' }, askScope(state.total, state.catalog.name))
    ].filter(Boolean));
    logBox.replaceChildren(...logChildren());
    logBox.scrollTop = logBox.scrollHeight;
  }

  function focusThread() {
    ['library-thread-button', 'library-ask', 'library-new-thread']
      .map(id => document.getElementById(id))
      .find(node => node && !node.disabled)
      ?.focus();
  }

  function renderBar() {
    const current = element.querySelector('.ask-bar');
    if (!current || state.renaming) return;
    const focusedId = current.contains(document.activeElement) ? document.activeElement.id : '';
    current.replaceWith(bar());
    if (focusedId) document.getElementById(focusedId)?.focus();
  }

  async function refreshConversations(catalogId) {
    const list = await api.listConversations(catalogId).catch(() => null);
    if (list && state.catalog?.id === catalogId && !state.pending) {
      state.conversations = list.conversations;
      renderBar();
    }
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (!visible) return;
    const waiting = state.status && (state.status.pending || state.status.summaries?.pending || !state.status.reachable);
    if (waiting && element.isConnected) pollTimer = setTimeout(refreshStatus, state.status.progress ? PROGRESS_POLL_MS : STATUS_POLL_MS);
  }

  async function refreshStatus() {
    const catalogId = state.catalog?.id;
    if (!catalogId) return;
    let status = null;
    try {
      status = await api.fetchAskStatus(catalogId);
    } catch {
      status = null;
    }
    if (state.catalog?.id !== catalogId) return;
    const wasBlocked = composerBlocked();
    state.status = status;
    trackProgress(status?.progress ?? null);
    if (!visible) return;
    if (!state.pending && !state.renaming) {
      const current = element.querySelector('.ask-status');
      if (current && wasBlocked === composerBlocked()) current.replaceWith(statusLine());
      else render();
    }
    schedulePoll();
  }

  async function openConversation(id) {
    state.menuOpen = false;
    state.renaming = false;
    state.error = '';
    const token = ++loadToken;
    if (!id) {
      state.conversation = null;
      render();
      return;
    }
    const conversation = await api.fetchConversation(id);
    if (token !== loadToken) return;
    state.conversation = conversation;
    render();
  }

  async function load() {
    const catalogId = state.catalog.id;
    const token = ++loadToken;
    render();
    try {
      const list = await api.listConversations(catalogId);
      if (token !== loadToken) return;
      state.conversations = list.conversations;
      await openConversation(state.conversations[0]?.id ?? null);
    } catch (error) {
      if (state.catalog?.id !== catalogId) return;
      state.error = error?.message || 'No se pudieron cargar las conversaciones.';
      render();
    }
    await refreshStatus();
  }

  async function ask(text) {
    const question = text.trim();
    if (!question || state.pending || !state.catalog) return;
    const catalogId = state.catalog.id;
    state.error = '';
    state.menuOpen = false;
    if (!state.conversation) {
      let created;
      try {
        created = await api.createConversation(catalogId);
      } catch (error) {
        state.error = error?.message || 'No se pudo crear la conversación.';
        render();
        return;
      }
      if (state.catalog?.id !== catalogId) return;
      state.conversations.unshift(created);
      state.conversation = { id: created.id, catalog_id: catalogId, title: created.title, messages: [] };
    }
    const conversation = state.conversation;
    const pending = { question, sources: [], text: '', scope: null, stage: '' };
    state.pending = pending;
    state.draft = '';
    announcer.textContent = '';
    const own = new AbortController();
    controller = own;
    render();
    let finished = false;
    let aborted = false;
    try {
      await api.askQuestion(conversation.id, question, event => {
        if (state.pending !== pending) return;
        if (event.type === 'scope') pending.scope = event.scope;
        if (event.type === 'stage') pending.stage = event.text;
        if (event.type === 'sources') pending.sources = event.sources;
        if (event.type === 'token') pending.text += event.text;
        if (event.type === 'done') {
          conversation.messages.push({ role: 'user', text: question, sources: [], stopped: false }, event.message);
          finished = true;
        }
        if (event.type === 'error') {
          state.error = event.message;
          state.draft = question;
          finished = true;
        }
        renderLog();
      }, own.signal);
    } catch (error) {
      if (error?.name === 'AbortError') {
        aborted = true;
        const partial = pending.text.trim();
        if (partial) {
          conversation.messages.push(
            { role: 'user', text: question, sources: [], stopped: false },
            { role: 'assistant', text: partial, sources: citedSources(partial, pending.sources), stopped: true, scope: pending.scope });
        } else {
          state.draft = question;
        }
      } else {
        state.error = error?.message || INTERRUPTED_MESSAGE;
        state.draft = question;
        finished = true;
      }
    }
    if (controller === own) controller = null;
    if (state.pending !== pending) return;
    if (!finished && !aborted) {
      state.error = INTERRUPTED_MESSAGE;
      state.draft = question;
    }
    state.pending = null;
    render();
    announcer.textContent = aborted ? STOPPED_NOTE : state.error || READY_NOTE;
    document.getElementById('library-ask')?.focus();
    await refreshConversations(catalogId);
    if (aborted) {
      setTimeout(() => {
        if (state.catalog?.id === catalogId && !state.pending) refreshConversations(catalogId);
      }, LATE_SAVE_MS);
    }
    refreshStatus();
  }

  async function submitRename(form) {
    const summary = currentSummary();
    if (!summary) return;
    const title = String(new FormData(form).get('title') ?? '').trim();
    if (!title) {
      state.renameError = 'Escribe un título.';
      render();
      document.getElementById('library-thread-rename')?.focus();
      return;
    }
    try {
      const updated = await api.renameConversation(summary.id, title);
      summary.title = updated.title;
      if (state.conversation) state.conversation.title = updated.title;
      state.renaming = false;
      state.renameError = '';
      render();
      focusThread();
      return;
    } catch (error) {
      state.renameError = error?.message || 'No se pudo renombrar.';
    }
    render();
  }

  async function removeConversation() {
    const summary = currentSummary();
    if (!summary) return;
    const accepted = await confirmDelete(`Eliminar ${summary.title}`, 'Se borrarán sus preguntas y respuestas. No se puede deshacer.');
    if (!accepted) {
      if (!element.contains(document.activeElement)) document.getElementById('library-thread-more')?.focus();
      return;
    }
    try {
      await api.deleteConversation(summary.id);
      state.conversations = state.conversations.filter(item => item.id !== summary.id);
      await openConversation(state.conversations[0]?.id ?? null);
      focusThread();
    } catch (error) {
      state.error = error?.message || 'No se pudo eliminar la conversación.';
      render();
    }
  }

  function showError(error) {
    state.error = error?.message || 'No se pudo completar la acción.';
    render();
  }

  const actions = {
    'toggle-threads': () => {
      state.menuOpen = !state.menuOpen;
      render();
      if (state.menuOpen) element.querySelector('.thread-row.is-selected, .thread-row')?.focus();
    },
    'open-thread': button => openConversation(button.dataset.id).then(focusThread).catch(showError),
    'new-thread': () => {
      loadToken += 1;
      state.conversation = null;
      state.menuOpen = false;
      state.renaming = false;
      state.error = '';
      render();
      document.getElementById('library-ask')?.focus();
    },
    'thread-menu': button => openMenu(button, [
      { action: 'rename', label: 'Renombrar' },
      { action: 'delete', label: 'Eliminar', danger: true }
    ], action => {
      if (action === 'rename') {
        state.renaming = true;
        state.renameError = '';
        render();
        document.getElementById('library-thread-rename')?.select();
      } else {
        removeConversation();
      }
    }),
    'cancel-rename': () => {
      state.renaming = false;
      state.renameError = '';
      render();
      focusThread();
    },
    suggest: button => ask(button.dataset.text),
    stop: () => controller?.abort(),
    source: button => openSource(button.dataset.transcript, Number(button.dataset.start))
  };

  element.addEventListener('click', event => {
    const button = event.target.closest('[data-ask-action]');
    if (button && element.contains(button)) actions[button.dataset.askAction](button);
  });

  element.addEventListener('submit', event => {
    event.preventDefault();
    const kind = event.target.dataset.askForm;
    if (kind === 'ask') ask(String(new FormData(event.target).get('question') ?? ''));
    if (kind === 'rename') submitRename(event.target);
  });

  element.addEventListener('input', event => {
    if (event.target.id === 'library-ask') state.draft = event.target.value;
  });

  element.addEventListener('keydown', event => {
    if (event.target.id === 'library-ask' && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask(event.target.value);
    }
    if (event.key === 'Escape' && event.target.id === 'library-thread-rename') {
      actions['cancel-rename']();
      return;
    }
    if (event.key === 'Escape' && state.menuOpen) {
      state.menuOpen = false;
      render();
      document.getElementById('library-thread-button')?.focus();
    }
  });

  document.addEventListener('click', event => {
    if (state.menuOpen && !event.target.closest('.thread-picker')) {
      state.menuOpen = false;
      render();
    }
  });

  function show(catalog, total) {
    const changed = state.catalog?.id !== catalog.id;
    state.catalog = catalog;
    state.total = total;
    visible = true;
    if (!changed) {
      if (!state.pending && !state.renaming) render();
      refreshStatus();
      return;
    }
    controller?.abort();
    Object.assign(state, {
      status: null,
      conversations: [],
      conversation: null,
      menuOpen: false,
      renaming: false,
      renameError: '',
      draft: '',
      pending: null,
      error: ''
    });
    load();
  }

  function hide() {
    visible = false;
    clearTimeout(pollTimer);
    state.menuOpen = false;
  }

  return { element, show, hide };
}
