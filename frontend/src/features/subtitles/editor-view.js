import { cancelJob } from '../../shared/api.js';
import { el, icon } from '../../shared/dom.js';
import { clock, digitStep } from '../../shared/time.js';
import { createAutosave } from './autosave.js';
import { createCaption, loadFonts } from './caption.js';
import {
  activeCueIndex,
  addCue,
  colorCue,
  correctCues,
  cueEnd,
  cueStart,
  cueText,
  formatTimecode,
  mergeCue,
  moveCue,
  parseTimecode,
  pickCues,
  picksSeveral,
  recutCues,
  removeCue,
  retextCue,
  setCueEnd,
  setCueStart,
  shownText,
  splitCue,
  wordsBefore
} from './cues-logic.js';
import { ORIGINAL_FRAMING, clampFraming, outputSize, sameFraming, zoomFraming } from './framing.js';
import { createFramingView } from './framing-view.js';
import { createHistory } from './history.js';
import './icons.js';
import { followJob } from './job-follow.js';
import { createProgressBlock } from './progress-block.js';
import { cueCountLabel, outputName, pickedCountLabel } from './project-texts.js';
import { presetStyle, styleForFormat } from './style-logic.js';
import { createStylePanel } from './style-panel.js';
import { exportProject, isConflict, needsVideo, saveProject, videoUrl } from './subtitles-api.js';
import { createTimeline } from './timeline.js';
import { createWordCheck } from './word-check.js';

const CANCELLED_MESSAGE = 'Trabajo cancelado.';
const ZOOM_STEP = 1.15;
const LISTEN_MARGIN_S = 1;
const NO_ROOM_MESSAGE = 'No hay espacio aquí. Mueve o acorta un subtítulo.';
const UNPLAYABLE_MESSAGE = 'El navegador no puede mostrar este video. Conviértelo a MP4 en Convertir para corregirlo mirándolo.';
const SAVE_TEXTS = {
  saving: 'Guardando…',
  saved: 'Guardado',
  failed: 'No se pudo guardar',
  conflict: 'Este proyecto cambió en otra ventana.'
};

const edgeTime = (cue, edge) => edge === 'start' ? cueStart(cue) : cueEnd(cue);
const seconds = value => `${value.toFixed(1).replace('.', ',')} s`;

export function createEditorView({ project, fonts, memory, jobId = null, onBack, onLocate, onReload }) {
  const source = { width: project.width, height: project.height };
  const { duration } = project;
  const controller = new AbortController();
  const { signal } = controller;
  const state = {
    cues: project.cues,
    style: project.style,
    preset: project.preset,
    words: project.words_per_cue,
    framing: clampFraming(project.framing, source),
    revision: project.revision,
    active: -1,
    group: [],
    unseen: false,
    time: 0,
    mode: 'idle',
    job: null,
    dragBase: null,
    stopAt: null,
    pointerDown: false,
    checkOnRelease: false,
    unplayable: false
  };
  const history = createHistory();
  let size = outputSize(state.framing, source);

  const video = el('video', { class: 'sub-video', src: videoUrl(project.id, project.revision), preload: 'auto', playsinline: true });
  const framingView = createFramingView({ video, source, onChange: changeFraming, onToggle: togglePlay });
  const frame = framingView.element;
  const caption = createCaption({ frame, fonts });
  const stage = el('div', { class: 'sub-stage' }, frame);
  const videoWarning = el('p', { class: 'field-hint preview-warning', role: 'status' });

  const iconButton = (name, label) => el('button', { class: 'trim-icon-button', type: 'button', 'aria-label': label }, icon(name));
  const playButton = el('button', { class: 'trim-play', type: 'button', 'aria-label': 'Reproducir', title: 'Reproducir o pausar (Ctrl+Espacio)' }, icon('sub-play'));
  const previousButton = iconButton('sub-previous', 'Subtítulo anterior');
  const nextButton = iconButton('sub-next', 'Subtítulo siguiente');
  const muteButton = iconButton('sub-sound', 'Silenciar');
  const fullscreenButton = iconButton('sub-fullscreen', 'Pantalla completa');
  const clockLabel = el('span', { class: 'trim-clock' });
  const seek = el('input', { type: 'range', min: 0, max: duration, step: 0.01, 'aria-label': 'Posición de reproducción' });
  const transport = el('div', { class: 'sub-transport' }, seek, playButton, previousButton, nextButton, clockLabel, muteButton, fullscreenButton);

  const countLabel = el('span', { class: 'sub-count' });
  const undoText = el('span');
  const undoButton = el('button', { class: 'text-button', type: 'button' }, 'Deshacer');
  const undoBar = el('div', { class: 'sub-undo', role: 'status', hidden: true }, undoText, undoButton);
  const list = el('ol', { class: 'sub-cues', tabindex: -1 });
  const addButton = el('button', { class: 'sub-add', type: 'button', title: 'Añadir un subtítulo en la posición del video' }, icon('sub-add'), 'Añadir');
  const listHead = el('div', { class: 'sub-list-head' }, el('p', { class: 'field-label' }, 'Subtítulos'), countLabel, addButton);
  const wordCheck = createWordCheck({
    signal,
    getCues: () => state.cues,
    onShow: showMatch,
    onListen: listenMatch,
    onChange: matches => {
      if (state.mode !== 'busy') replaceCues(correctCues(state.cues, matches), 'Palabra corregida');
    },
    onEmpty: () => list.focus({ preventScroll: true })
  });
  let listWidth = 0;

  const panel = createStylePanel({ source, fonts, onStyle: changeStyle, onCueColor: changeCueColor, onCueColorOpen: () => video.pause(), onPreset: choosePreset, onWords: changeWords, onFormat: chooseFormat, onZoom: changeZoom });
  const timeline = createTimeline({
    duration,
    onSeek: seekTo,
    onSelect: index => setActive(index, true),
    onPick: pickCue,
    onDragStart: () => { state.dragBase = state.cues; },
    onDrag: dragCue,
    onDragEnd: () => { state.dragBase = null; }
  });

  const saveText = el('span');
  const retryButton = el('button', { class: 'text-button', type: 'button', hidden: true }, 'Reintentar');
  const reloadButton = el('button', { class: 'text-button', type: 'button', hidden: true }, 'Cargar la última versión');
  const saveStatus = el('span', { class: 'sub-saved', role: 'status' }, icon('sub-check'), saveText, retryButton, reloadButton);
  const burnButton = el('button', { class: 'primary-button', type: 'button' }, 'Quemar subtítulos');
  const burnAgainButton = el('button', { class: 'secondary-button', type: 'button' }, 'Quemar de nuevo');
  const downloadLink = el('a', { class: 'download-link', href: '#', download: true }, 'Descargar video');
  const progress = createProgressBlock('Quemando subtítulos');
  const cancelButton = el('button', { class: 'secondary-button', type: 'button' }, 'Cancelar');
  const backButton = el('button', { class: 'text-button sub-back', type: 'button' }, '← Proyectos');
  const problem = el('p', { class: 'sub-problem', role: 'alert', hidden: true });
  const locateButton = el('button', { class: 'text-button', type: 'button' }, 'Buscar video…');
  const grid = el('div', { class: 'sub-grid' },
    el('div', { class: 'sub-col-cues' }, listHead, wordCheck.element, undoBar, list),
    el('div', { class: 'sub-col-video' }, stage, videoWarning, transport),
    el('div', { class: 'sub-col-style' }, panel.element));
  const timelineArea = el('div', {}, timeline.element,
    el('p', { class: 'field-hint sub-timeline-hint' }, 'Arrastra los bordes de un bloque para cambiar cuándo empieza o termina. El archivo original se mantiene intacto.'));
  const element = el('section', { class: 'panel workspace sub-wide', 'aria-label': 'Editor de subtítulos' },
    el('div', { class: 'sub-bar' },
      backButton,
      el('span', { class: 'sub-bar-copy' }, el('strong', { title: project.name }, project.name),
        el('small', {}, `${clock(duration)} · ${source.width} × ${source.height} · sale como ${outputName(project.name)}`)),
      el('div', { class: 'sub-bar-actions' }, saveStatus, progress.element, cancelButton, burnButton, burnAgainButton, downloadLink)),
    problem,
    grid,
    timelineArea);

  const autosave = createAutosave({
    isConflict,
    onState: showSaveState,
    send: async () => {
      const saved = await saveProject(project.id, {
        revision: state.revision,
        cues: state.cues,
        style: state.style,
        preset: state.preset,
        framing: state.framing,
        words_per_cue: state.words
      });
      state.revision = saved.revision;
    }
  });

  function showSaveState(name) {
    saveText.textContent = SAVE_TEXTS[name];
    saveStatus.classList.toggle('is-failed', name === 'failed' || name === 'conflict');
    retryButton.hidden = name !== 'failed';
    reloadButton.hidden = name !== 'conflict';
  }

  function showProblem(error) {
    problem.hidden = !error;
    if (!error) return;
    problem.replaceChildren(error.message, ...(needsVideo(error) ? [locateButton] : []));
  }

  function setMode(mode) {
    state.mode = mode;
    const busy = mode === 'busy';
    saveStatus.hidden = busy;
    progress.element.hidden = !busy;
    cancelButton.hidden = !busy;
    burnButton.hidden = mode !== 'idle';
    burnButton.disabled = state.cues.length === 0;
    burnAgainButton.hidden = mode !== 'done';
    downloadLink.hidden = mode !== 'done';
    element.classList.toggle('is-locked', busy);
    addButton.disabled = busy;
    [list, undoBar, wordCheck.element, panel.element, timeline.element].forEach(part => { part.inert = busy; });
  }

  function edited() {
    if (state.job) {
      memory.clear(state.job);
      state.job = null;
    }
    showProblem(null);
    setMode('idle');
    autosave.change();
  }

  function showUndo(text) {
    undoText.textContent = text ?? '';
    undoBar.hidden = !text;
  }

  function snapshot() {
    const { cues, words, style, preset, framing } = state;
    return { cues, words, style, preset, framing };
  }

  function remember(key = null, text = null) {
    history.record(snapshot(), key);
    showUndo(text);
  }

  function showMark(mark, { highlight_color: color }) {
    mark.hidden = !color;
    mark.style.setProperty('--swatch', color ?? '');
  }

  function cueMark(cue, index) {
    const label = `Cambiar el color propio del subtítulo ${index + 1}`;
    const mark = el('button', { class: 'sub-mark', type: 'button', title: label, 'aria-label': label, 'aria-haspopup': 'dialog' });
    mark.addEventListener('click', () => {
      if (!state.group.includes(index)) setActive(index, false);
    });
    panel.attachCueColor(mark);
    showMark(mark, cue);
    return mark;
  }

  function showHighlight() {
    element.classList.toggle('is-plain', !state.style.highlight);
    panel.updateCueColor(picked().map(index => state.cues[index]), state.style);
  }

  function changeCueColor(color) {
    const indexes = picked();
    remember(color && `color:${indexes}`);
    state.cues = state.cues.map((cue, index) => indexes.includes(index) ? colorCue(cue, color) : cue);
    indexes.forEach(index => {
      timeline.updateCue(index, state.cues[index]);
      showMark(list.children[index].querySelector('.sub-mark'), state.cues[index]);
    });
    showHighlight();
    refresh();
    edited();
  }

  function cueRow(cue, index) {
    const number = index + 1;
    const time = (edge, label, value) => el('input', { type: 'text', 'data-time': edge, value: formatTimecode(value), 'aria-label': `${label} del subtítulo ${number}`, title: 'Usa ↑ y ↓ para cambiar el dígito del cursor', inputmode: 'decimal', spellcheck: 'false', autocomplete: 'off' });
    const action = (name, text, label, options = {}) => el('button', { class: options.danger && 'is-danger', type: 'button', 'data-action': name, title: label, 'aria-label': label, disabled: options.disabled }, icon(`sub-${name}`), text);
    const text = el('textarea', { class: 'sub-text', rows: 1, lang: 'es', spellcheck: 'true', 'aria-label': `Texto del subtítulo ${number}` });
    text.value = shownText(cue);
    return el('li', { class: 'sub-cue', 'data-index': index },
      el('span', { class: 'sub-num' }, String(number)),
      el('div', { class: 'sub-times' }, time('start', 'Inicio', cueStart(cue)), '→', time('end', 'Final', cueEnd(cue)), el('span', { class: 'sub-length' }, seconds(cueEnd(cue) - cueStart(cue))), cueMark(cue, index)),
      text,
      el('div', { class: 'sub-actions' },
        action('split', 'Partir', 'Partir en el cursor'),
        action('merge', 'Unir', 'Unir con el siguiente', { disabled: index === state.cues.length - 1 }),
        action('remove', 'Eliminar', 'Eliminar subtítulo', { danger: true })));
  }

  function fitTexts(areas) {
    areas.forEach(area => { area.style.height = 'auto'; });
    const heights = areas.map(area => area.scrollHeight + 2);
    areas.forEach((area, index) => { area.style.height = `${heights[index]}px`; });
  }

  function fitAllTexts(top = list.scrollTop) {
    fitTexts([...list.querySelectorAll('.sub-text')]);
    list.scrollTop = top;
  }

  function renderCues() {
    const top = list.scrollTop;
    if (state.cues.length !== list.children.length) state.group = [];
    state.active = Math.min(state.active, state.cues.length - 1);
    list.replaceChildren(...state.cues.map(cueRow));
    panel.closeCueColor();
    fitAllTexts(top);
    timeline.setCues(state.cues);
    showPicked();
    refresh();
    wordCheck.check();
  }

  function refreshTimes(index) {
    const row = list.children[index];
    const cue = state.cues[index];
    row.querySelector('[data-time="start"]').value = formatTimecode(cueStart(cue));
    row.querySelector('[data-time="end"]').value = formatTimecode(cueEnd(cue));
    row.querySelector('.sub-length').textContent = seconds(cueEnd(cue) - cueStart(cue));
  }

  function replaceCue(index, cue, key = null) {
    if (cue === state.cues[index]) return;
    remember(key);
    state.cues = state.cues.with(index, cue);
    timeline.updateCue(index, cue);
    refresh();
    edited();
  }

  function replaceCues(cues, text) {
    if (!cues) return;
    remember(null, text);
    state.cues = cues;
    renderCues();
    edited();
  }

  function cueWithEdge(index, edge, value) {
    return edge === 'start' ? setCueStart(state.cues, index, value) : setCueEnd(state.cues, index, value, duration);
  }

  function moveEdge(index, edge, value) {
    const cue = state.cues[index];
    const next = cueWithEdge(index, edge, value);
    if (cueStart(next) !== cueStart(cue) || cueEnd(next) !== cueEnd(cue)) replaceCue(index, next, `time:${edge}:${index}`);
    refreshTimes(index);
  }

  function stepTime(field, direction) {
    const value = parseTimecode(field.value);
    if (value === null) return;
    const caret = field.selectionStart;
    const index = Number(field.closest('.sub-cue').dataset.index);
    const edge = field.dataset.time;
    const target = value + direction * digitStep(formatTimecode(value), caret);
    const moved = edgeTime(cueWithEdge(index, edge, target), edge) - edgeTime(state.cues[index], edge);
    if (showsSavedTime(field) && moved * direction < 0) return;
    moveEdge(index, edge, target);
    field.setSelectionRange(caret, caret);
  }

  function insertCue() {
    const added = addCue(state.cues, state.unplayable ? state.time : video.currentTime, duration);
    if (!added) {
      showProblem({ message: NO_ROOM_MESSAGE });
      return;
    }
    video.pause();
    state.active = added.index;
    replaceCues(added.cues, 'Subtítulo añadido');
    seekTo(cueStart(state.cues[added.index]));
    setActive(added.index, true);
    const text = list.children[added.index].querySelector('.sub-text');
    text.focus({ preventScroll: true });
    text.select();
  }

  function picked() {
    if (state.group.length) return state.group;
    return state.active < 0 ? [] : [state.active];
  }

  function showPicked() {
    const indexes = picked();
    const several = indexes.length > 1;
    [...list.children].forEach((row, index) => row.classList.toggle('is-active', indexes.includes(index)));
    timeline.setPicked(indexes);
    element.classList.toggle('has-several', several);
    countLabel.textContent = several ? pickedCountLabel(indexes.length) : cueCountLabel(state.cues.length);
    showHighlight();
  }

  function pickCue(index, range) {
    video.pause();
    const indexes = pickCues(picked(), index, range);
    state.active = indexes.at(-1);
    state.group = indexes.length > 1 ? indexes : [];
    if (state.group.length) state.unseen = true;
    list.focus({ preventScroll: true });
    showPicked();
  }

  function clearGroup() {
    if (!state.group.length) return;
    state.group = [];
    showPicked();
  }

  function setActive(index, reveal) {
    if (index !== state.active || state.group.length) {
      state.active = index;
      state.group = [];
      showPicked();
    }
    const row = list.children[index];
    if (!row || !reveal) return;
    const box = row.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    if (box.top < view.top) list.scrollTop += box.top - view.top;
    else if (box.bottom > view.bottom) list.scrollTop += box.bottom - view.bottom;
  }

  function showCueAtTime() {
    const index = activeCueIndex(state.cues, state.time);
    if (index < 0) return false;
    state.unseen = false;
    setActive(index, !list.contains(document.activeElement));
    return true;
  }

  function refresh() {
    caption.draw(state.time, state.cues, state.style);
  }

  function applyFraming() {
    size = outputSize(state.framing, source);
    element.classList.toggle('is-landscape', size.width > size.height);
    framingView.update(state.framing);
    caption.setSize(size);
    panel.setSize(size);
    panel.update(state);
  }

  function showTime(time, follow) {
    state.time = time;
    clockLabel.textContent = `${clock(time)} / ${clock(duration)}`;
    seek.value = time;
    timeline.setTime(time, follow);
    refresh();
  }

  function seekTo(time) {
    state.stopAt = null;
    const target = Math.min(Math.max(time, 0), duration);
    if (!state.unplayable) video.currentTime = target;
    showTime(target, true);
    if (!showCueAtTime()) clearGroup();
  }

  function visitCue(index) {
    const moves = index !== state.active || state.unseen;
    state.unseen = false;
    setActive(index, false);
    if (moves && video.paused) seekTo(cueStart(state.cues[index]));
  }

  function matchWords({ first, count }) {
    return state.cues.flatMap(cue => cue.words).slice(first, first + count);
  }

  function showMatch(match) {
    if (video.paused) seekTo(matchWords(match)[0][1]);
  }

  function listenMatch(match) {
    const words = matchWords(match);
    seekTo(words[0][1] - LISTEN_MARGIN_S);
    state.stopAt = words.at(-1)[2] + LISTEN_MARGIN_S;
    video.play().catch(() => { state.stopAt = null; });
  }

  function togglePlay() {
    if (state.unplayable) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }

  function step(offset) {
    if (!state.cues.length) return;
    const current = activeCueIndex(state.cues, state.time);
    const base = current >= 0 ? current : Math.max(state.active, 0);
    const index = Math.min(Math.max(base + offset, 0), state.cues.length - 1);
    seekTo(cueStart(state.cues[index]));
    setActive(index, true);
  }

  function followPlayback() {
    if (signal.aborted || video.paused) return;
    showTime(video.currentTime, true);
    framingView.drawBackdrop();
    showCueAtTime();
    requestAnimationFrame(followPlayback);
  }

  function showPlaying() {
    playButton.replaceChildren(icon(video.paused ? 'sub-play' : 'sub-pause'));
    playButton.setAttribute('aria-label', video.paused ? 'Reproducir' : 'Pausar');
  }

  function dragCue(index, edge, offset) {
    const base = state.dragBase;
    const cue = base[index];
    const next = edge === 'start'
      ? setCueStart(base, index, cueStart(cue) + offset)
      : edge === 'end'
        ? setCueEnd(base, index, cueEnd(cue) + offset, duration)
        : moveCue(base, index, cueStart(cue) + offset, duration);
    replaceCue(index, next, `move:${index}`);
    refreshTimes(index);
  }

  function applyStyle(style, preset, key = null) {
    remember(key);
    Object.assign(state, { style, preset });
    panel.update(state);
    showHighlight();
    refresh();
    edited();
  }

  function changeStyle(patch) {
    applyStyle({ ...state.style, ...patch }, null, `style:${Object.keys(patch)}`);
  }

  function choosePreset(id) {
    const style = presetStyle(id, size);
    const font = fonts.some(item => item.id === style.font) ? style.font : state.style.font;
    applyStyle({ ...style, font }, id);
  }

  function changeFraming(framing, key = null) {
    if (state.mode === 'busy') return;
    remember(key);
    state.framing = framing;
    framingView.update(framing);
    panel.update(state);
    edited();
  }

  function chooseFormat(format) {
    remember();
    const framing = { ...ORIGINAL_FRAMING, format };
    Object.assign(state, { framing, style: styleForFormat(state.style, size, outputSize(framing, source)) });
    applyFraming();
    refresh();
    edited();
  }

  function changeZoom(change) {
    const { framing } = state;
    const next = change === 'reset'
      ? { ...ORIGINAL_FRAMING, format: framing.format }
      : zoomFraming(framing, source, change === 'in' ? framing.zoom * ZOOM_STEP : framing.zoom / ZOOM_STEP);
    if (!sameFraming(next, framing)) changeFraming(next, change === 'reset' ? null : 'framing:zoom');
  }

  function changeWords(words) {
    remember(null, 'Subtítulos cortados de nuevo');
    state.words = words;
    state.cues = recutCues(state.cues, words);
    state.active = -1;
    state.group = [];
    renderCues();
    edited();
  }

  function restore(next) {
    if (!next) return;
    panel.closeColors();
    const field = document.activeElement?.closest('.sub-text, [data-time]');
    const focused = field ? Number(field.closest('.sub-cue').dataset.index) : -1;
    const caret = field?.selectionStart;
    const recut = next.cues !== state.cues;
    Object.assign(state, next);
    showUndo(null);
    applyFraming();
    if (recut) renderCues();
    else refresh();
    showHighlight();
    if (recut && field) {
      const edge = field.dataset.time;
      const target = list.children[Math.min(focused, state.cues.length - 1)]?.querySelector(edge ? `[data-time="${edge}"]` : '.sub-text');
      target?.focus({ preventScroll: true });
      if (edge) target?.setSelectionRange(caret, caret);
    }
    edited();
  }

  const undo = () => restore(history.undo(snapshot()));
  const redo = () => restore(history.redo(snapshot()));

  function showsSavedTime(field) {
    const edge = field.dataset.time;
    if (!edge) return false;
    const cue = state.cues[Number(field.closest('.sub-cue').dataset.index)];
    return field.value === formatTimecode(edgeTime(cue, edge));
  }

  function ignoresKeys() {
    return !element.offsetParent || document.querySelector('dialog[open]');
  }

  function useHistory(event) {
    const key = event.key.toLowerCase();
    const field = event.target;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return;
    if (ignoresKeys() || state.mode === 'busy') return;
    if (field.matches('input[type="text"], input[type="search"]') && !showsSavedTime(field)) return;
    event.preventDefault();
    if (field.matches('.sub-text') && !field.value.trim()) {
      field.value = shownText(state.cues[Number(field.closest('.sub-cue').dataset.index)]);
      fitTexts([field]);
    } else if (key === 'y' || event.shiftKey) {
      redo();
    } else {
      undo();
    }
  }

  async function follow(id) {
    state.job = id;
    setMode('busy');
    progress.begin('Preparando el video.');
    const done = await followJob(id, job => progress.update(job), signal);
    downloadLink.href = done.download_url;
    setMode('done');
  }

  function burnFailed(error) {
    if (error?.name === 'AbortError') return;
    if (state.job) memory.clear(state.job);
    state.job = null;
    setMode('idle');
    if (isConflict(error)) showSaveState('conflict');
    else if (error.message !== CANCELLED_MESSAGE) showProblem(error);
  }

  async function burn() {
    showProblem(null);
    progress.begin('Guardando los cambios.');
    setMode('busy');
    cancelButton.disabled = true;
    try {
      await autosave.flush();
      await loadFonts(fonts);
      const lineBreaks = state.cues.map(cue => caption.breaks(cue, state.style));
      const job = await exportProject(project.id, state.revision, lineBreaks);
      memory.write(job.id, project.id);
      cancelButton.disabled = false;
      await follow(job.id);
    } catch (error) {
      burnFailed(error);
    } finally {
      cancelButton.disabled = false;
    }
  }

  async function resumeBurn(id) {
    try {
      await follow(id);
    } catch (error) {
      burnFailed(error?.status === 404 ? { message: CANCELLED_MESSAGE } : error);
    }
  }

  async function leave() {
    const conflictShown = !reloadButton.hidden;
    try {
      await autosave.flush();
    } catch (error) {
      if (error?.status !== 404 && !(isConflict(error) && conflictShown)) return;
    }
    onBack();
  }

  function checkAfterClick() {
    state.pointerDown = false;
    if (!state.checkOnRelease) return;
    state.checkOnRelease = false;
    setTimeout(() => {
      if (!signal.aborted) wordCheck.checkIfChanged();
    }, 0);
  }

  function pickedRow(event) {
    const editing = event.shiftKey && event.target === document.activeElement;
    if (!picksSeveral(event) || editing || event.target.closest('.sub-actions')) return null;
    return event.target.closest('.sub-cue');
  }

  list.addEventListener('mousedown', event => {
    if (pickedRow(event)) event.preventDefault();
  });
  list.addEventListener('click', event => {
    const row = pickedRow(event);
    if (!row) return;
    event.stopPropagation();
    pickCue(Number(row.dataset.index), event.shiftKey);
  }, { capture: true });
  list.addEventListener('focusin', event => {
    const row = event.target.closest('.sub-cue');
    if (!row) return;
    const index = Number(row.dataset.index);
    if (event.target.matches('.sub-mark') && state.group.includes(index)) return;
    visitCue(index);
  });
  list.addEventListener('input', event => {
    if (!event.target.matches('.sub-text')) return;
    const index = Number(event.target.closest('.sub-cue').dataset.index);
    fitTexts([event.target]);
    const next = retextCue(state.cues[index], event.target.value);
    if (next && cueText(next) !== cueText(state.cues[index])) replaceCue(index, next, `text:${index}`);
  });
  list.addEventListener('change', event => {
    const edge = event.target.dataset.time;
    if (!edge) return;
    const index = Number(event.target.closest('.sub-cue').dataset.index);
    const value = parseTimecode(event.target.value);
    if (value === null) refreshTimes(index);
    else moveEdge(index, edge, value);
  });
  list.addEventListener('focusout', event => {
    if (!event.target.matches('.sub-text') || !event.target.isConnected) return;
    if (state.pointerDown) state.checkOnRelease = true;
    else wordCheck.checkIfChanged();
    const cue = state.cues[Number(event.target.closest('.sub-cue').dataset.index)];
    if (!cue || event.target.value === shownText(cue)) return;
    event.target.value = shownText(cue);
    fitTexts([event.target]);
  });
  list.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('.sub-text') && !event.isComposing) event.preventDefault();
    if (!event.target.dataset.time || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    stepTime(event.target, event.key === 'ArrowUp' ? 1 : -1);
  });
  list.addEventListener('click', event => {
    if (!state.group.length || picksSeveral(event) || event.target.closest('.sub-mark')) return;
    const row = event.target.closest('.sub-cue');
    if (row) visitCue(Number(row.dataset.index));
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const row = button.closest('.sub-cue');
    const index = Number(row.dataset.index);
    if (button.dataset.action === 'split') {
      const text = row.querySelector('.sub-text');
      replaceCues(splitCue(state.cues, index, wordsBefore(text.value, text.selectionStart)), 'Subtítulo partido');
    } else if (button.dataset.action === 'merge') {
      replaceCues(mergeCue(state.cues, index), 'Subtítulos unidos');
    } else {
      replaceCues(removeCue(state.cues, index), 'Subtítulo eliminado');
    }
    if (!document.contains(button)) (list.children[index]?.querySelector('.sub-text') ?? undoButton).focus({ preventScroll: true });
  });
  element.addEventListener('keydown', event => {
    if (!event.ctrlKey || event.code !== 'Space') return;
    event.preventDefault();
    togglePlay();
  });

  addButton.addEventListener('click', insertCue);
  undoButton.addEventListener('click', undo);
  element.addEventListener('pointerdown', history.press);
  element.addEventListener('pointerdown', () => { state.pointerDown = true; });
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, history.release, { signal });
    window.addEventListener(type, checkAfterClick, { signal });
  }
  window.addEventListener('keydown', useHistory, { signal });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.isChoosing() && !ignoresKeys()) clearGroup();
  }, { signal });
  playButton.addEventListener('click', togglePlay);
  previousButton.addEventListener('click', () => step(-1));
  nextButton.addEventListener('click', () => step(1));
  seek.addEventListener('input', () => seekTo(Number(seek.value)));
  muteButton.addEventListener('click', () => {
    video.muted = !video.muted;
    muteButton.setAttribute('aria-pressed', String(video.muted));
    muteButton.setAttribute('aria-label', video.muted ? 'Activar sonido' : 'Silenciar');
  });
  fullscreenButton.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stage.requestFullscreen?.();
  });
  stage.addEventListener('dblclick', () => fullscreenButton.click());
  video.addEventListener('play', () => {
    showPlaying();
    clearGroup();
    panel.closeCueColor();
    requestAnimationFrame(followPlayback);
  });
  video.addEventListener('pause', () => {
    state.stopAt = null;
    showPlaying();
  });
  video.addEventListener('timeupdate', () => {
    if (state.stopAt !== null && video.currentTime >= state.stopAt) video.pause();
  });
  video.addEventListener('ended', showPlaying);
  video.addEventListener('loadedmetadata', () => {
    if (!video.videoWidth) videoWarning.textContent = UNPLAYABLE_MESSAGE;
  });
  video.addEventListener('error', () => {
    if (signal.aborted) return;
    state.unplayable = true;
    playButton.disabled = true;
    wordCheck.disableListening();
    videoWarning.textContent = UNPLAYABLE_MESSAGE;
  });

  backButton.addEventListener('click', leave);
  retryButton.addEventListener('click', () => {
    showSaveState('saving');
    autosave.flush().catch(() => {});
  });
  reloadButton.addEventListener('click', onReload);
  locateButton.addEventListener('click', onLocate);
  burnButton.addEventListener('click', burn);
  burnAgainButton.addEventListener('click', burn);
  cancelButton.addEventListener('click', () => {
    if (!state.job) return;
    cancelButton.disabled = true;
    cancelJob(state.job).catch(() => { cancelButton.disabled = false; });
  });
  window.addEventListener('beforeunload', event => {
    if (autosave.dirty()) event.preventDefault();
  }, { signal });

  const resizing = new ResizeObserver(() => {
    if (!element.offsetParent) return;
    timeline.layout();
    framingView.layout();
    refresh();
    if (list.offsetWidth === listWidth) return;
    listWidth = list.offsetWidth;
    fitAllTexts();
  });
  resizing.observe(frame);
  resizing.observe(listHead);
  resizing.observe(timeline.element);

  applyFraming();
  showSaveState('saved');
  setMode('idle');

  return {
    element,
    projectId: project.id,
    mount() {
      timeline.layout();
      renderCues();
      seekTo(state.cues.length ? cueStart(state.cues[0]) : 0);
      loadFonts(fonts).then(() => {
        caption.invalidate();
        refresh();
      });
      if (jobId) resumeBurn(jobId);
    },
    pause: () => video.pause(),
    recheck: wordCheck.recheck,
    save: () => autosave.flush(),
    destroy() {
      controller.abort();
      autosave.close();
      resizing.disconnect();
      video.pause();
      video.removeAttribute('src');
      video.load();
      element.remove();
    }
  };
}
