import { cancelJob, fetchTranscribeHardware } from '../../shared/api.js';
import { el } from '../../shared/dom.js';
import { createOptionPicker } from '../../shared/option-picker.js';
import { UPLOAD_WAIT_MESSAGE, uploadMeta } from '../../shared/remote-texts.js';
import { clock } from '../../shared/time.js';
import { followJob, untilAnswered } from './job-follow.js';
import { createProgressBlock } from './progress-block.js';
import { outputName } from './project-texts.js';
import { WORD_OPTIONS, createSegments } from './style-panel.js';
import { createProject, fetchProjectByJob } from './subtitles-api.js';

const GPU_ERRORS = new Set(['gpu_memory', 'gpu_unavailable']);
const UNPLAYABLE_MESSAGE = 'El navegador no puede mostrar este video. Conviértelo a MP4 en Convertir para corregirlo mirándolo.';
const LANGUAGES = [['es', 'Español'], ['auto', 'Detectar idioma'], ['en', 'Inglés'], ['pt', 'Portugués']];

const stem = name => name.replace(/\.[^.]+$/, '');

export function createPrepareView({ source, models, formatBytes, memory, jobId = null, saved = {}, onOptions = () => {}, onChange, onCreated }) {
  const controller = new AbortController();
  const { signal } = controller;
  let words = WORD_OPTIONS.some(option => option.value === saved.words) ? saved.words : 3;
  let device = 'gpu';
  let job = null;
  let busy = false;
  let dimensions = '';

  const meta = el('small', { class: 'file-meta' });
  const fill = el('span', { class: 'upload-fill' });
  const track = el('span', { class: 'upload-track', role: 'progressbar', 'aria-label': 'Subida', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true }, fill);
  const retry = el('button', { class: 'text-button', type: 'button', hidden: true }, 'Reintentar');
  const change = el('button', { class: 'text-button trim-replace', type: 'button' }, 'Cambiar');
  const name = source?.name ?? 'Video en proceso';
  const video = source && el('video', { class: 'sub-preview', src: source.url, controls: true, preload: 'metadata', playsinline: true });
  const videoNote = el('p', { class: 'field-hint preview-warning', role: 'status' });

  const picker = el('div', { class: 'model-picker' },
    el('input', { type: 'hidden', name: 'model', value: models.some(model => model.id === saved.model) ? saved.model : 'small' }),
    el('button', { class: 'model-picker-button', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }),
    el('ul', { class: 'model-picker-list', role: 'listbox', tabindex: -1, 'aria-label': 'Modelo', hidden: true }));
  const modelPicker = createOptionPicker({
    root: picker,
    options: models,
    inputName: 'model',
    idPrefix: 'subtitles-model',
    meters: [{ key: 'speed', label: 'Velocidad' }, { key: 'accuracy', label: 'Precisión' }],
    label: 'Modelo',
    onChange: () => rememberOptions()
  });
  const language = el('select', { 'aria-label': 'Idioma' }, LANGUAGES.map(([value, label]) => el('option', { value }, label)));
  if (LANGUAGES.some(([value]) => value === saved.language)) language.value = saved.language;
  const segments = createSegments({ name: 'subtitle_first_words', label: 'Palabras por subtítulo', options: WORD_OPTIONS, value: words, onChange: value => { words = value; rememberOptions(); } });
  const rememberOptions = () => onOptions({ model: modelPicker.current().id, language: language.value, words });
  language.addEventListener('change', rememberOptions);
  const options = el('div', { class: 'sub-prep' },
    el('div', {}, el('p', { class: 'field-label' }, 'Modelo'), picker),
    el('div', {}, el('p', { class: 'field-label' }, 'Idioma'), language),
    el('div', {}, el('p', { class: 'field-label' }, 'Palabras por subtítulo'), segments.element),
    el('div', { class: 'choice-card empty-state' }, el('span', { class: 'format-badge' }, 'MP4'),
      el('div', {}, el('h3', {}, source ? outputName(stem(name)) : 'Video subtitulado'), el('p', {}, 'Primero se transcribe; después corriges y eliges el estilo antes de quemar.'))));

  const feedback = el('p', { class: 'form-feedback', role: 'status', 'aria-live': 'polite' });
  const cpuButton = el('button', { class: 'secondary-button', type: 'button', hidden: true }, 'Usar CPU');
  const submit = el('button', { class: 'primary-button', type: 'submit' }, 'Transcribir video');
  const progress = createProgressBlock('Transcribiendo');
  const cancel = el('button', { class: 'secondary-button progress-cancel', type: 'button' }, 'Cancelar');
  progress.element.append(cancel);
  const status = el('b');
  const form = el('form', { class: 'tool-form', novalidate: true },
    el('div', { class: 'workflow' },
      el('div', { class: 'workflow-column' },
        el('h2', { class: 'step-heading' }, el('span', { class: 'step-number' }, '1'), el('span', {}, 'Selecciona un video')),
        el('div', { class: 'drop-area compact-drop trim-drop has-files' },
          el('div', { class: 'trim-file-row' },
            el('span', { class: 'file-thumb', 'aria-hidden': 'true' }, (name.match(/\.([^.]+)$/)?.[1] ?? 'video').toUpperCase()),
            el('span', { class: 'file-copy' }, el('strong', { title: name }, name), el('span', {}, meta, retry), track),
            change),
          video,
          videoNote)),
      el('div', { class: 'workflow-column options-column' },
        el('h2', { class: 'step-heading' }, el('span', { class: 'step-number' }, '2'), el('span', {}, 'Transcribe el video')),
        options)),
    el('div', { class: 'form-bottom' }, el('span', {}, 'El archivo original se mantiene intacto.'), feedback,
      el('div', { class: 'form-actions' }, cpuButton, submit)));
  const element = el('div', { class: 'work-area' },
    el('section', { class: 'panel workspace', 'aria-label': 'Preparar el video' }, el('div', { class: 'panel-inner' }, form)),
    el('aside', { class: 'result-rail', 'aria-label': 'Estado del resultado' },
      el('section', { class: 'panel result-panel' },
        el('div', { class: 'result-panel-heading' }, el('h2', {}, 'Resultado'), el('span', { class: 'format-badge', 'aria-hidden': 'true' }, 'MP4')),
        progress.element,
        el('div', { class: 'result-row' }, el('span', {}, 'Formato'), el('b', {}, 'MP4 · H.264')),
        el('div', { class: 'result-row' }, el('span', {}, 'Estado'), status),
        el('p', { class: 'result-note' }, 'El proyecto se guarda solo al terminar de transcribir.'))));

  function setFeedback(text, tone = 'error') {
    feedback.textContent = text;
    feedback.classList.toggle('is-info', tone === 'info');
  }

  function render() {
    const upload = source?.upload;
    meta.textContent = upload ? uploadMeta(upload, formatBytes) : [dimensions, source && formatBytes(source.size)].filter(Boolean).join(' · ');
    meta.classList.toggle('is-failed', upload?.state === 'failed');
    retry.hidden = upload?.state !== 'failed';
    track.hidden = upload?.state !== 'uploading';
    const percent = upload?.size ? upload.received / upload.size * 100 : 0;
    fill.style.width = `${percent}%`;
    track.setAttribute('aria-valuenow', String(Math.round(percent)));
    submit.disabled = busy || !source?.token;
    change.disabled = busy;
    options.inert = busy;
    options.classList.toggle('is-busy', busy);
    progress.element.hidden = !busy;
    status.textContent = busy ? 'Transcribiendo' : upload ? 'Subiendo el video' : 'Listo para transcribir';
  }

  function showSource() {
    if (source.upload?.state === 'uploading') setFeedback(UPLOAD_WAIT_MESSAGE, 'info');
    else setFeedback(source.error ?? '');
    render();
  }

  async function follow(id) {
    job = id;
    const done = await followJob(id, update => progress.update(update), signal);
    const project = await untilAnswered(() => fetchProjectByJob(done.id), { signal, isFinal: error => error.status !== 0 });
    signal.throwIfAborted();
    memory.clear(id);
    onCreated(project);
  }

  async function run(start) {
    busy = true;
    cpuButton.hidden = true;
    setFeedback('');
    progress.begin('Preparando el video.');
    cancel.disabled = !jobId;
    video?.pause();
    render();
    try {
      const id = await start();
      cancel.disabled = false;
      await follow(id);
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (job) memory.clear(job);
      busy = false;
      job = null;
      cpuButton.hidden = !GPU_ERRORS.has(error?.code) || !source;
      setFeedback(error?.message || 'No se pudo transcribir el video.', error?.code === 'cancelled' ? 'info' : 'error');
      if (!source) onChange(error?.message);
      else render();
    }
  }

  async function submitProject() {
    const created = await createProject({
      token: source.token,
      options: { model: modelPicker.current().id, language: language.value, device },
      words_per_cue: words
    });
    memory.write(created.id, null);
    return created.id;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!busy && source?.token) run(submitProject);
  });
  cpuButton.addEventListener('click', () => {
    device = 'cpu';
    run(submitProject);
  });
  cancel.addEventListener('click', () => {
    if (!job) return;
    cancel.disabled = true;
    cancelJob(job).catch(() => { cancel.disabled = false; });
  });
  change.addEventListener('click', () => onChange(''));
  retry.addEventListener('click', () => source.start());
  video?.addEventListener('loadedmetadata', () => {
    if (!video.videoWidth) {
      videoNote.textContent = UNPLAYABLE_MESSAGE;
      return;
    }
    dimensions = `${clock(video.duration)} · ${video.videoWidth} × ${video.videoHeight}`;
    render();
  });
  video?.addEventListener('error', () => {
    if (!signal.aborted) videoNote.textContent = UNPLAYABLE_MESSAGE;
  });
  fetchTranscribeHardware(signal).then(hardware => {
    if (hardware.gpu === null) device = 'cpu';
  }, () => {});

  if (source) showSource();
  else run(async () => jobId);

  return {
    element,
    showSource,
    busy: () => busy,
    pause: () => video?.pause(),
    destroy() {
      controller.abort();
      video?.pause();
      video?.removeAttribute('src');
      video?.load();
      source?.release();
      element.remove();
    }
  };
}
