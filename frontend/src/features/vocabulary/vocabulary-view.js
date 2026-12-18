import { el, icon, registerIcons } from '../../shared/dom.js';
import { fetchLibrary } from '../library/library-api.js';
import { NO_CATALOG } from '../library/library-logic.js';
import * as api from './vocabulary-api.js';
import {
  IDLE_MESSAGE,
  appliedMessage,
  applyLabel,
  approveLabel,
  audioSource,
  canApprove,
  changesToApply,
  countChanges,
  emptyReview,
  matchPlace,
  nextPending,
  prepareCorrections,
  statusText
} from './vocabulary-logic.js';

const ALL_CATALOGS = 'all';
const ACTION_ERROR = 'No se pudo completar la acción.';
const APPLY_ERROR = 'No se pudieron aplicar los cambios. Vuelve a intentar.';
const AUDIO_ERROR = 'No se pudo reproducir el audio.';
const DECISION_STATUS = { approve: 'approved', reject: 'rejected', undo: 'pending' };

registerIcons({
  'vocabulary-arrow': '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  'vocabulary-play': '<path d="M8 5v14l11-7z"/>',
  'vocabulary-pause': '<path d="M8 5v14M16 5v14"/>'
});

const stepHeading = (number, text) => el('h2', { class: 'step-heading' },
  el('span', { class: 'step-number' }, number), el('span', {}, text));
const note = (title, text) => el('div', { class: 'empty-note' }, title && el('strong', {}, title), text);
const change = item => el('span', { class: 'vocabulary-change' },
  el('del', {}, item.found), icon('vocabulary-arrow'), el('ins', {}, item.text));

export function createVocabularyView({ root, audio }) {
  const state = {
    words: [], hintComplete: true, transcripts: 0, corrections: [],
    catalog: ALL_CATALOGS, index: -1, playing: null, loaded: false, busy: false, message: ''
  };
  let queue = Promise.resolve();
  let pending = 0;

  const scope = el('select', { id: 'vocabulary-scope', 'aria-label': 'Dónde buscar' });
  const picks = el('div', { class: 'vocabulary-picks' });
  const detail = el('div', {});
  const status = el('span', { role: 'status' });
  const feedback = el('p', { class: 'form-feedback', role: 'alert' });
  const applyButton = el('button', { class: 'primary-button', type: 'button', id: 'vocabulary-apply' });
  const wordInput = el('input', {
    type: 'text', id: 'vocabulary-word', maxlength: 60, autocomplete: 'off',
    placeholder: 'Nombre bien escrito', 'aria-label': 'Nombre o palabra bien escrita'
  });
  const variantInput = el('input', {
    type: 'text', id: 'vocabulary-variant', maxlength: 60, autocomplete: 'off', hidden: true,
    placeholder: 'Cómo aparece escrito ahora', 'aria-label': 'Cómo aparece escrito ahora'
  });
  const variantButton = el('button', { class: 'text-button', type: 'button' }, '¿El error suena muy distinto?');
  const addButton = el('button', { class: 'secondary-button', type: 'submit' }, 'Agregar');
  const wordFeedback = el('p', { class: 'form-feedback', role: 'alert' });
  const hintNote = el('p', { class: 'vocabulary-hint', hidden: true }, 'Como pista se usan las más recientes.');
  const wordList = el('ul', { class: 'vocabulary-words', 'aria-label': 'Mis palabras' });
  const form = el('form', { class: 'vocabulary-form' },
    el('div', { class: 'vocabulary-add' }, wordInput, addButton), variantInput, variantButton, wordFeedback);

  root.append(
    el('section', { class: 'panel workspace', 'aria-label': 'Área de trabajo' }, el('div', { class: 'panel-inner' },
      el('div', { class: 'workflow' },
        el('div', { class: 'workflow-column' }, stepHeading(1, 'Elige una corrección'), scope, picks),
        el('div', { class: 'workflow-column' }, stepHeading(2, 'Revisa dónde aparece'), detail)),
      el('div', { class: 'form-bottom' }, status, feedback, applyButton))),
    el('aside', { class: 'result-rail' }, el('section', { class: 'panel result-panel' },
      el('div', { class: 'result-panel-heading' }, el('h2', {}, 'Mis palabras')), form, hintNote, wordList)));

  const focus = id => document.getElementById(id)?.focus({ preventScroll: true });
  const current = () => state.corrections[state.index];

  function stopAudio() {
    state.playing = null;
    audio.pause();
  }

  function renderScope(catalogs) {
    const options = [[ALL_CATALOGS, 'Toda la biblioteca'], ...catalogs.map(catalog => [catalog.id, catalog.name]), [NO_CATALOG, 'Sin catálogo']];
    if (!options.some(([value]) => value === state.catalog)) state.catalog = ALL_CATALOGS;
    scope.replaceChildren(...options.map(([value, label]) => el('option', { value }, label)));
    scope.value = state.catalog;
  }

  function renderPicks() {
    if (!state.loaded) {
      picks.replaceChildren(note('', state.busy ? 'Buscando…' : 'No se pudo buscar.'));
    } else if (!state.corrections.length) {
      picks.replaceChildren(note(...emptyReview({ words: state.words.length, transcripts: state.transcripts })));
    } else {
      picks.replaceChildren(...state.corrections.map((item, index) => el('button', {
        class: `vocabulary-pick is-${item.status}`,
        type: 'button',
        id: `vocabulary-pick-${index}`,
        'data-pick': index,
        'aria-pressed': String(index === state.index)
      }, change(item), el('small', {}, statusText(item)))));
    }
  }

  function matchRow(item, match, index) {
    const playing = state.playing === match;
    const playLabel = !match.audio ? 'No se encontró el audio' : playing ? 'Pausar' : 'Escuchar este momento';
    const checkbox = el('input', { type: 'checkbox', id: `vocabulary-match-${index}`, 'data-match': index, disabled: state.busy || item.status !== 'pending' });
    checkbox.checked = match.on;
    return el('li', { class: 'vocabulary-match' },
      checkbox,
      el('label', { for: `vocabulary-match-${index}` },
        el('span', {}, match.parts.map(part => (part.marked ? el('mark', {}, part.text) : part.text))),
        el('small', {}, matchPlace(match))),
      el('button', {
        class: 'vocabulary-icon', type: 'button', id: `vocabulary-play-${index}`, 'data-play': index,
        disabled: !match.audio || state.busy, 'aria-label': playLabel, title: playLabel
      }, icon(playing ? 'vocabulary-pause' : 'vocabulary-play')));
  }

  function decisionButton(decision, label, className, disabled = false) {
    return el('button', {
      class: className, type: 'button', id: `vocabulary-${decision}`, 'data-decision': decision, disabled: state.busy || disabled
    }, label);
  }

  function renderDetail() {
    const item = current();
    if (!item) {
      detail.replaceChildren(note('', 'Elige una corrección para ver sus frases.'));
      return;
    }
    const scroll = detail.querySelector('.vocabulary-matches')?.scrollTop ?? 0;
    const matches = el('ul', { class: 'vocabulary-matches' }, item.matches.map((match, index) => matchRow(item, match, index)));
    const buttons = item.status === 'pending'
      ? [decisionButton('reject', 'Rechazar', 'secondary-button'), decisionButton('approve', approveLabel(item), 'primary-button', !canApprove(item))]
      : [decisionButton('undo', 'Deshacer', 'secondary-button')];
    detail.replaceChildren(el('div', { class: 'vocabulary-detail' }, matches, el('div', { class: 'vocabulary-actions' }, buttons)));
    matches.scrollTop = scroll;
  }

  function renderBar() {
    const count = countChanges(state.corrections);
    status.textContent = state.message || IDLE_MESSAGE;
    applyButton.textContent = applyLabel(count);
    applyButton.disabled = state.busy || !count;
  }

  function renderWords() {
    addButton.disabled = state.busy;
    hintNote.hidden = state.hintComplete;
    wordList.replaceChildren(...state.words.map(word => el('li', {},
      el('div', {}, el('strong', {}, word.text), word.variant ? el('small', {}, `También «${word.variant}»`) : null),
      el('button', {
        class: 'vocabulary-icon', type: 'button', 'data-remove': word.id, disabled: state.busy, 'aria-label': `Eliminar ${word.text}`
      }, icon('close')))));
  }

  function render() {
    scope.disabled = state.busy;
    renderPicks();
    renderDetail();
    renderBar();
    renderWords();
  }

  function select(index) {
    if (index === state.index) return;
    stopAudio();
    detail.replaceChildren();
    state.index = index;
  }

  async function load() {
    const library = await fetchLibrary();
    renderScope(library.catalogs);
    const [vocabulary, review] = await Promise.all([api.fetchWords(), api.fetchReview(state.catalog)]);
    const selected = current();
    stopAudio();
    state.words = vocabulary.words;
    state.hintComplete = vocabulary.hint_complete;
    state.transcripts = review.transcripts;
    state.corrections = prepareCorrections(review.corrections, state.corrections);
    const same = state.corrections.findIndex(item => item.word_id === selected?.word_id && item.found === selected?.found);
    state.index = same === -1 ? nextPending(state.corrections, -1) : same;
    state.loaded = true;
  }

  function run(operation, { target = feedback, message = null } = {}) {
    const focused = document.activeElement?.id;
    pending += 1;
    state.busy = true;
    render();
    const task = queue.then(async () => {
      feedback.textContent = '';
      wordFeedback.textContent = '';
      let done = false;
      try {
        await operation();
        done = true;
      } catch (error) {
        target.textContent = message ?? (error?.message || ACTION_ERROR);
      }
      pending -= 1;
      state.busy = pending > 0;
      render();
      if (!done && focused) focus(focused);
      return done;
    });
    queue = task;
    return task;
  }

  async function changeScope() {
    state.catalog = scope.value;
    state.message = '';
    state.corrections = [];
    state.index = -1;
    state.loaded = false;
    await run(load);
    focus('vocabulary-scope');
  }

  async function decide(decision) {
    const item = current();
    const index = state.index;
    state.message = '';
    const done = await run(async () => {
      if (decision === 'reject') await api.rejectCorrection(item);
      if (decision === 'undo' && item.status === 'rejected') await api.undoRejection(item);
      item.status = DECISION_STATUS[decision];
      if (decision !== 'undo') select(nextPending(state.corrections, index));
    });
    if (done) focus(decision === 'undo' ? 'vocabulary-approve' : `vocabulary-pick-${state.index}`);
  }

  async function apply() {
    const applied = await run(async () => {
      const result = await api.applyChanges(changesToApply(state.corrections));
      state.message = appliedMessage(result);
      state.corrections = state.corrections.filter(item => item.status === 'pending');
      state.index = state.corrections.length ? 0 : -1;
    }, { message: APPLY_ERROR });
    if (!applied) return;
    await run(load);
    focus(state.corrections.length ? `vocabulary-pick-${state.index}` : 'vocabulary-word');
  }

  async function addWord() {
    const text = wordInput.value.trim();
    state.message = '';
    if (text && await run(() => api.addWord(text, variantInput.value.trim()), { target: wordFeedback })) {
      wordInput.value = '';
      variantInput.value = '';
      variantInput.hidden = true;
      variantButton.hidden = false;
      await run(load);
    }
    wordInput.focus();
  }

  async function removeWord(id) {
    state.message = '';
    if (await run(() => api.deleteWord(id), { target: wordFeedback })) await run(load);
    wordInput.focus();
  }

  function play(index) {
    const match = current().matches[index];
    if (state.playing === match) {
      stopAudio();
    } else {
      feedback.textContent = '';
      state.playing = match;
      audio.src = audioSource(match);
      audio.play().catch(error => {
        if (error?.name === 'AbortError' || state.playing !== match) return;
        feedback.textContent = AUDIO_ERROR;
        showStopped();
      });
    }
    renderDetail();
    focus(`vocabulary-play-${index}`);
  }

  function showStopped() {
    const focused = document.activeElement?.id;
    state.playing = null;
    renderDetail();
    if (focused?.startsWith('vocabulary-')) focus(focused);
  }

  picks.addEventListener('click', event => {
    const button = event.target.closest('[data-pick]');
    if (!button || state.busy) return;
    select(Number(button.dataset.pick));
    renderPicks();
    renderDetail();
    focus(`vocabulary-pick-${state.index}`);
  });
  detail.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || state.busy) return;
    if (button.dataset.decision) decide(button.dataset.decision);
    else play(Number(button.dataset.play));
  });
  detail.addEventListener('change', event => {
    if (state.busy) return;
    const index = Number(event.target.dataset.match);
    current().matches[index].on = event.target.checked;
    renderDetail();
    focus(`vocabulary-match-${index}`);
  });
  audio.addEventListener('pause', () => {
    if (state.playing && audio.paused) showStopped();
  });
  audio.addEventListener('error', () => {
    if (!state.playing) return;
    feedback.textContent = AUDIO_ERROR;
    showStopped();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!state.busy) addWord();
  });
  variantButton.addEventListener('click', () => {
    variantButton.hidden = true;
    variantInput.hidden = false;
    variantInput.focus();
  });
  wordList.addEventListener('click', event => {
    const button = event.target.closest('[data-remove]');
    if (button) removeWord(button.dataset.remove);
  });
  scope.addEventListener('change', changeScope);
  applyButton.addEventListener('click', apply);
  renderScope([]);

  return {
    show() {
      state.message = '';
      return run(load);
    },
    hide: stopAudio
  };
}
