import { el, icon } from '../../shared/dom.js';
import { REASONS, checkWords, rejectCorrection, undoRejection } from '../../shared/vocabulary.js';
import './icons.js';

const REJECT_ERROR = 'No se pudo rechazar. Vuelve a intentar.';
const UNDO_ERROR = 'No se pudo deshacer. Vuelve a intentar.';

const keyOf = item => `${item.word_id}\n${item.found}`;

export function createWordCheck({ signal, getCues, onShow, onListen, onChange, onEmpty }) {
  let corrections = [];
  let index = 0;
  let checkedCues = null;
  let pending = null;
  let opened = false;
  let rejected = null;
  let message = '';
  let busy = false;

  const summary = el('span');
  const openButton = el('button', { class: 'text-button', type: 'button' }, 'Revisar');
  const closed = el('div', { class: 'sub-check-line', hidden: true }, summary, openButton);
  const found = el('del');
  const text = el('ins');
  const position = el('span');
  const arrow = (name, label) => el('button', { class: 'sub-check-icon', type: 'button', title: label, 'aria-label': label }, icon(name));
  const previousButton = arrow('sub-back', 'Corrección anterior');
  const nextButton = arrow('sub-forward', 'Corrección siguiente');
  const closeButton = arrow('close', 'Cerrar');
  const steps = el('span', { class: 'sub-check-steps' }, previousButton, position, nextButton);
  const detail = el('p', { class: 'sub-check-detail' });
  const listenButton = el('button', { class: 'secondary-button', type: 'button' }, icon('sub-play'), 'Escuchar');
  const rejectButton = el('button', { class: 'secondary-button', type: 'button' }, 'Rechazar');
  const changeButton = el('button', { class: 'primary-button', type: 'button' });
  const card = el('div', { hidden: true },
    el('div', { class: 'sub-check-line' }, el('strong', { class: 'sub-check-change', 'aria-live': 'polite' }, found, icon('sub-arrow'), text), steps, closeButton),
    detail,
    el('div', { class: 'sub-check-actions' }, listenButton, rejectButton, changeButton));
  const note = el('span');
  const undoButton = el('button', { class: 'text-button', type: 'button' }, 'Deshacer');
  const noteLine = el('div', { class: 'sub-check-line', role: 'status', hidden: true }, note, undoButton);
  const element = el('div', { class: 'sub-check', role: 'group', 'aria-label': 'Palabras por revisar', hidden: true }, closed, card, noteLine);

  const current = () => corrections[index];

  function showNote(next) {
    message = next;
    render();
  }

  function restoreFocus(item) {
    if (item) (opened ? changeButton : openButton).focus({ preventScroll: true });
    else if (!noteLine.hidden && !undoButton.hidden) undoButton.focus({ preventScroll: true });
    else onEmpty();
  }

  function render() {
    const item = current();
    const focused = document.activeElement;
    const held = Boolean(focused) && element.contains(focused);
    note.textContent = message;
    undoButton.hidden = !rejected;
    noteLine.hidden = !message;
    closed.hidden = !item || opened;
    card.hidden = !item || !opened;
    element.hidden = !item && noteLine.hidden;
    if (held && [element, closed, card, noteLine, undoButton].some(part => part.hidden && part.contains(focused))) restoreFocus(item);
    if (!item) return;
    summary.textContent = corrections.length === 1 ? '1 palabra por revisar' : `${corrections.length} palabras por revisar`;
    found.textContent = item.found;
    text.textContent = item.text;
    position.textContent = `${index + 1} de ${corrections.length}`;
    steps.hidden = corrections.length === 1;
    const times = item.matches.length;
    detail.textContent = `${times === 1 ? '1 vez' : `${times} veces`} · ${REASONS[item.reason]}`;
    changeButton.textContent = times === 1 ? 'Cambiar' : `Cambiar ${times}`;
  }

  function clearNote() {
    rejected = null;
    message = '';
  }

  async function search(request) {
    const { cues } = request;
    let next = [];
    try {
      if (cues.length) next = (await checkWords(cues.flatMap(cue => cue.words))).corrections;
    } catch {
      next = [];
    }
    if (signal.aborted || pending !== request || getCues() !== cues) return;
    if (checkedCues !== cues) clearNote();
    const shown = current() && keyOf(current());
    const kept = next.findIndex(item => keyOf(item) === shown);
    corrections = next;
    index = kept === -1 ? Math.max(Math.min(index, next.length - 1), 0) : kept;
    checkedCues = cues;
    if (!next.length) opened = false;
    render();
  }

  function check() {
    const cues = getCues();
    if (pending?.cues === cues) return pending.promise;
    const request = { cues };
    pending = request;
    request.promise = search(request).finally(() => {
      if (pending === request) pending = null;
    });
    return request.promise;
  }

  async function ready() {
    const item = current();
    if (checkedCues !== getCues()) await check();
    return item && checkedCues === getCues() && current() && keyOf(current()) === keyOf(item) ? current() : null;
  }

  function show() {
    if (opened && current() && checkedCues === getCues()) onShow(current().matches[0]);
  }

  async function act(action) {
    if (busy) return;
    busy = true;
    try {
      const item = await ready();
      if (!item || signal.aborted) return;
      clearNote();
      render();
      await action(item);
    } finally {
      busy = false;
      if (!signal.aborted) render();
    }
  }

  async function reject(item) {
    try {
      await rejectCorrection(item);
    } catch {
      showNote(REJECT_ERROR);
      return;
    }
    if (signal.aborted) return;
    rejected = item;
    showNote('No se volverá a proponer.');
    pending = null;
    await check();
    show();
  }

  async function undoReject() {
    if (busy) return;
    busy = true;
    const item = rejected;
    try {
      await undoRejection(item);
      if (signal.aborted) return;
      opened = true;
      pending = null;
      await check();
      if (signal.aborted) return;
      const restored = corrections.findIndex(other => keyOf(other) === keyOf(item));
      if (restored !== -1) index = restored;
      clearNote();
      render();
      show();
    } catch {
      showNote(UNDO_ERROR);
    } finally {
      busy = false;
      if (!signal.aborted) render();
    }
  }

  const move = offset => act(() => {
    index = (index + offset + corrections.length) % corrections.length;
    render();
    show();
  });

  function onSinglePress(button, action) {
    button.addEventListener('click', event => {
      if (!(event.detail > 1)) act(action);
    });
    button.addEventListener('keydown', event => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    });
  }

  openButton.addEventListener('click', () => act(() => {
    opened = true;
    render();
    changeButton.focus({ preventScroll: true });
    show();
  }));
  closeButton.addEventListener('click', () => {
    opened = false;
    clearNote();
    render();
    openButton.focus({ preventScroll: true });
  });
  previousButton.addEventListener('click', () => move(-1));
  nextButton.addEventListener('click', () => move(1));
  listenButton.addEventListener('click', () => act(item => onListen(item.matches[0])));
  onSinglePress(rejectButton, reject);
  onSinglePress(changeButton, async item => {
    onChange(item.matches);
    await check();
    show();
  });
  undoButton.addEventListener('click', undoReject);

  return {
    element,
    check,
    checkIfChanged: () => checkedCues === getCues() ? null : check(),
    recheck() {
      pending = null;
      return check();
    },
    disableListening() { listenButton.disabled = true; }
  };
}
