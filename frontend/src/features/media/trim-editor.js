import { clock } from '../../shared/time.js';
import { parseTime } from './media.js';
import { captureFrames } from './trim-media.js';
import { loadPeaks } from '../../shared/waveform.js';
import { bindVolumeControls } from '../../shared/media-controls.js';
import { bindTimecodeField } from './timecode-field.js';
import {
  clampEdge,
  coversWholeFile,
  formatTimecode,
  meetsMinimumSelection,
  moveSelection,
  outputDuration,
  previewStart,
  previewStep,
  rulerTicks
} from './trim-logic.js';

const FRAME_COUNT = 16;
const FRAME_RATIO = 16 / 9;
const MIN_FRAME_WIDTH = 58;
const DRAG_THRESHOLD_PIXELS = 3;
const PLAY_PATH = 'm8 5 11 7-11 7Z';
const PAUSE_PATH = 'M7 5h4v14H7zM13 5h4v14h-4z';

function timeFromPointer(event, element, duration) {
  const box = element.getBoundingClientRect();
  return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * duration;
}

function placeRange(element, first, last, duration) {
  const left = first / duration * 100;
  const right = last / duration * 100;
  element.style.left = `${left}%`;
  element.style.width = `${right - left}%`;
  element.hidden = right <= left;
}

export function createTrimEditor({ form, media, onSelectionChange, onPlayError }) {
  const root = form.querySelector('[data-trim-editor]');
  const surface = root.querySelector('[data-trim-surface]');
  const track = root.querySelector('[data-trim-track]');
  const canvas = track.querySelector('canvas');
  const ruler = root.querySelector('[data-trim-ruler]');
  const clockLabel = root.querySelector('[data-trim-clock]');
  const seekBar = root.querySelector('[data-media-seek]');
  const toggles = [...root.querySelectorAll('[data-media-toggle]')];
  const playIcons = [...root.querySelectorAll('[data-play-icon]')];
  const previewButton = form.querySelector('[data-play-selection]');
  const note = form.querySelector('[data-trim-note]');
  const selectionLabel = form.querySelector('[data-trim-selection]');
  const outputLabel = form.querySelector('[data-trim-output]');
  const warning = form.querySelector('[data-trim-warning]');
  const parts = Object.fromEntries(['before', 'after', 'selection', 'playhead'].map(name => [
    name,
    track.querySelector(`[data-trim-part="${name}"]`)
  ]));
  const handles = {
    start: track.querySelector('[data-time-range="start"]'),
    end: track.querySelector('[data-time-range="end"]')
  };
  const isVideo = media.tagName === 'VIDEO';
  let duration = 0;
  let selection = { start: 0, end: 0 };
  let peaks = null;
  let frames = [];
  let previewing = false;
  let drag = null;
  let animation = 0;
  let visuals = null;

  const mode = () => form.elements.mode.value;
  const snapshot = () => ({ ...selection, mode: mode(), duration });
  const locked = () => handles.start.disabled;

  function writeFields() {
    form.elements.start.value = formatTimecode(selection.start);
    form.elements.end.value = formatTimecode(selection.end);
  }

  function draw() {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(box.width * ratio);
    const height = Math.round(box.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, box.width, box.height);
    if (isVideo) drawFrames(context, box);
    else drawWave(context, box);
  }

  function drawFrames(context, box) {
    const frameWidth = Math.max(MIN_FRAME_WIDTH, box.height * FRAME_RATIO);
    const count = Math.ceil(box.width / frameWidth);
    for (let index = 0; index < count; index += 1) {
      const frame = frames[Math.min(FRAME_COUNT - 1, Math.floor((index + 0.5) / count * FRAME_COUNT))];
      if (frame) context.drawImage(frame, index * frameWidth, 0, frameWidth - 1, box.height);
    }
  }

  function drawWave(context, box) {
    const styles = getComputedStyle(document.documentElement);
    const kept = styles.getPropertyValue('--accent').trim();
    const removed = styles.getPropertyValue('--dash').trim();
    const middle = box.height / 2;
    if (!peaks?.length || !duration) {
      context.fillStyle = removed;
      context.fillRect(0, middle - 1, box.width, 2);
      return;
    }
    const count = Math.floor(box.width / 3);
    const isDelete = mode() === 'delete';
    for (let index = 0; index < count; index += 1) {
      const first = Math.floor(index / count * peaks.length);
      const last = Math.max(first + 1, Math.ceil((index + 1) / count * peaks.length));
      let peak = 0;
      for (let position = first; position < last && position < peaks.length; position += 1) peak = Math.max(peak, peaks[position]);
      const time = (index + 0.5) / count * duration;
      const inside = time >= selection.start && time <= selection.end;
      context.fillStyle = isDelete !== inside ? kept : removed;
      const barHeight = Math.max(2, peak * (box.height - 18));
      context.fillRect(index * 3, middle - barHeight / 2, 2, barHeight);
    }
  }

  function paintPlayback() {
    const current = Number.isFinite(media.currentTime) ? media.currentTime : 0;
    clockLabel.textContent = `${clock(current)} / ${clock(duration)}`;
    if (duration) parts.playhead.style.left = `${Math.min(100, current / duration * 100)}%`;
    if (seekBar) {
      seekBar.max = String(duration);
      seekBar.value = String(Math.min(current, duration));
      seekBar.setAttribute('aria-valuetext', clock(current));
    }
    const path = media.paused ? PLAY_PATH : PAUSE_PATH;
    playIcons.forEach(icon => icon.setAttribute('d', path));
    toggles.forEach(button => button.setAttribute('aria-label', media.paused ? 'Reproducir' : 'Pausar'));
    previewButton.textContent = previewing && !media.paused
      ? 'Detener'
      : mode() === 'delete' ? 'Reproducir resultado' : 'Reproducir selección';
  }

  function paint() {
    const isDelete = mode() === 'delete';
    track.classList.toggle('is-delete', isDelete);
    note.textContent = isDelete ? 'Quita el tramo marcado y une lo que queda.' : 'Guarda solo el tramo marcado.';
    if (duration) {
      placeRange(parts.selection, selection.start, selection.end, duration);
      if (isDelete) {
        parts.before.hidden = true;
        parts.after.hidden = true;
      } else {
        placeRange(parts.before, 0, selection.start, duration);
        placeRange(parts.after, selection.end, duration, duration);
      }
      for (const edge of ['start', 'end']) {
        handles[edge].style.left = `${selection[edge] / duration * 100}%`;
        handles[edge].setAttribute('aria-valuemin', '0');
        handles[edge].setAttribute('aria-valuemax', String(duration));
        handles[edge].setAttribute('aria-valuenow', String(selection[edge]));
        handles[edge].setAttribute('aria-valuetext', formatTimecode(selection[edge]));
      }
      selectionLabel.textContent = formatTimecode(selection.end - selection.start);
      outputLabel.textContent = formatTimecode(outputDuration(snapshot()));
    } else {
      selectionLabel.textContent = '—';
      outputLabel.textContent = '—';
    }
    warning.hidden = !duration || !coversWholeFile(snapshot());
    paintPlayback();
    draw();
  }

  function commit(next) {
    selection = next;
    writeFields();
    paint();
    onSelectionChange();
  }

  function seek(time) {
    media.currentTime = time;
    paintPlayback();
  }

  function renderRuler() {
    ruler.replaceChildren(...rulerTicks(duration).map(time => {
      const tick = document.createElement('span');
      tick.style.left = `${time / duration * 100}%`;
      tick.textContent = clock(time);
      return tick;
    }));
  }

  function runFrame() {
    if (media.paused) {
      animation = 0;
      return;
    }
    if (previewing && !media.seeking) {
      const step = previewStep({ ...snapshot(), time: media.currentTime });
      if (step.stop) media.pause();
      else if (step.seek !== undefined) media.currentTime = step.seek;
    }
    paintPlayback();
    animation = requestAnimationFrame(runFrame);
  }

  function syncFromFields() {
    if (!duration) return;
    try {
      const start = parseTime(form.elements.start.value);
      const end = parseTime(form.elements.end.value);
      if (start >= 0 && end <= duration && start < end && meetsMinimumSelection(start, end)) {
        selection = { start, end };
        paint();
      }
    } catch {
    }
  }

  async function playPreview() {
    if (previewing && !media.paused) {
      media.pause();
      return;
    }
    previewing = true;
    try {
      media.currentTime = previewStart(snapshot());
      await media.play();
    } catch (error) {
      previewing = false;
      paintPlayback();
      if (error?.name !== 'AbortError') onPlayError('No se pudo reproducir la selección.');
    }
  }

  async function togglePlayback() {
    if (!media.paused) {
      media.pause();
      return;
    }
    previewing = false;
    try {
      if (media.ended) media.currentTime = 0;
      await media.play();
    } catch (error) {
      if (error?.name !== 'AbortError') onPlayError('No se pudo reproducir el archivo.');
    }
  }

  function load(nextDuration) {
    duration = nextDuration;
    let start = 0;
    let end = duration;
    try {
      const typedStart = parseTime(form.elements.start.value);
      const typedEnd = form.elements.end.value.trim() ? parseTime(form.elements.end.value) : duration;
      if (typedStart >= 0 && typedEnd <= duration && typedStart < typedEnd && meetsMinimumSelection(typedStart, typedEnd)) {
        start = typedStart;
        end = typedEnd;
      }
    } catch {
    }
    selection = { start, end };
    writeFields();
    surface.hidden = false;
    renderRuler();
    paint();
  }

  function reset() {
    visuals?.abort();
    visuals = null;
    duration = 0;
    selection = { start: 0, end: 0 };
    peaks = null;
    frames = [];
    previewing = false;
    drag = null;
    surface.hidden = true;
    track.classList.remove('is-loading');
    ruler.replaceChildren();
    paint();
  }

  async function loadVisuals(entry) {
    visuals?.abort();
    const controller = new AbortController();
    visuals = controller;
    track.classList.add('is-loading');
    try {
      if (isVideo) {
        await captureFrames(entry.url, FRAME_COUNT, controller.signal, (index, frame) => {
          frames[index] = frame;
          draw();
        });
      } else {
        peaks = await loadPeaks('trim_audio', entry, controller.signal);
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
      peaks = null;
    }
    if (visuals === controller) {
      track.classList.remove('is-loading');
      draw();
    }
  }

  track.addEventListener('pointerdown', event => {
    if (!duration || locked()) return;
    track.setPointerCapture(event.pointerId);
    const handle = event.target.closest('[data-time-range]');
    if (handle) {
      handle.focus();
      drag = { kind: 'edge', edge: handle.dataset.timeRange };
    } else if (event.target.closest('[data-trim-part="selection"]')) {
      drag = {
        kind: 'body',
        x: event.clientX,
        time: timeFromPointer(event, track, duration),
        selection: { ...selection },
        moved: false
      };
    } else {
      drag = { kind: 'seek' };
      seek(timeFromPointer(event, track, duration));
    }
  });

  track.addEventListener('pointermove', event => {
    if (!drag) return;
    const time = timeFromPointer(event, track, duration);
    if (drag.kind === 'edge') {
      commit(clampEdge(selection, drag.edge, time, duration));
      seek(selection[drag.edge]);
    } else if (drag.kind === 'seek') {
      seek(time);
    } else {
      if (Math.abs(event.clientX - drag.x) > DRAG_THRESHOLD_PIXELS) drag.moved = true;
      if (drag.moved) commit(moveSelection(drag.selection, time - drag.time, duration));
    }
  });

  const finishDrag = event => {
    if (drag?.kind === 'body' && !drag.moved && event.type === 'pointerup') seek(timeFromPointer(event, track, duration));
    drag = null;
  };
  track.addEventListener('pointerup', finishDrag);
  track.addEventListener('pointercancel', finishDrag);

  Object.entries(handles).forEach(([edge, handle]) => {
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || !duration) return;
      event.preventDefault();
      const amount = (event.shiftKey ? 1 : 0.1) * (event.key === 'ArrowLeft' ? -1 : 1);
      commit(clampEdge(selection, edge, selection[edge] + amount, duration));
    });
  });

  toggles.forEach(button => button.addEventListener('click', togglePlayback));
  previewButton.addEventListener('click', playPreview);
  seekBar?.addEventListener('input', () => seek(Number(seekBar.value)));
  bindVolumeControls(root, media);
  const fieldLimit = () => duration || Infinity;
  bindTimecodeField(form.elements.start, { max: fieldLimit });
  bindTimecodeField(form.elements.end, { max: fieldLimit });
  form.elements.start.addEventListener('input', syncFromFields);
  form.elements.end.addEventListener('input', syncFromFields);
  [...form.querySelectorAll('input[name="mode"]')].forEach(radio => radio.addEventListener('change', paint));
  media.addEventListener('play', () => {
    paintPlayback();
    if (!animation) animation = requestAnimationFrame(runFrame);
  });
  media.addEventListener('pause', () => {
    previewing = false;
    paintPlayback();
  });
  media.addEventListener('ended', () => {
    previewing = false;
    paintPlayback();
  });
  media.addEventListener('seeked', paintPlayback);
  new ResizeObserver(draw).observe(track);
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  paint();

  return {
    load,
    reset,
    loadVisuals,
    outputSeconds: () => (duration ? outputDuration(snapshot()) : 0),
    coversWholeFile: () => Boolean(duration) && coversWholeFile(snapshot())
  };
}
