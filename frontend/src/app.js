import { APIError, cancelJob, createUpload, deleteUpload, fetchActiveJob, fetchJob, fetchLocalInfo, fetchTranscribeHardware, fetchTranscript, fetchUploadStatus, localPreviewUrl, pickLocalFile, sendUploadChunk, submitJob, submitLocalJob, waitForJob } from './shared/api.js';
import { bindDropZone } from './shared/drop.js';
import { DROP_BLOCKED_MESSAGE, DROP_OFF_NOTE, dropDecision, fileKind } from './shared/drop-settings.js';
import { createSettingsDialog } from './shared/settings-dialog.js';
import { createHeavyFileDialog } from './shared/heavy-file-dialog.js';
import { changesToolOptions, isControlDisabled } from './shared/form-controls.js';
import { captureField, readSavedOptions, restoreOptions, saveOptions } from './shared/remembered-options.js';
import { collectImageOptions, formatBytes, updateImageOptionVisibility, validateImageFiles } from './features/images/images.js';
import { collectAudioOptions, collectTrimOptions, MAX_MEDIA_BYTES, MAX_VIDEO_BYTES } from './features/media/media.js';
import { createTrimEditor } from './features/media/trim-editor.js';
import { createMediaPlayer } from './features/media/media-player.js';
import { estimateTrimVideoBytes, trimAudioOutputDetail, videoOutputDetail } from './features/media/media-info.js';
import { createAudioControls } from './features/media/audio-controls.js';
import { createCompressControls } from './features/media/compress-controls.js';
import { collectCompressOptions } from './features/media/compress-options.js';
import { createSpeedControls } from './features/media/speed-controls.js';
import { AUDIO_EXTENSION_MESSAGE, audioExtension, audioFormatLabel, collectSpeedAudioOptions, collectSpeedOptions, estimateTrimAudioBytes, isSpeedText } from './features/media/speed-options.js';
import { videoFormatName } from './features/media/video-output.js';
import { SPEED_KIND_TOOLS, SPEED_TOOLS, readSpeedKind, speedKindOfTool, writeSpeedKind } from './features/media/speed-kind.js';
import { TRIM_KIND_TOOLS, TRIM_TOOLS, readTrimKind, trimKindOfTool, writeTrimKind } from './features/media/trim-kind.js';
import { createSpeedAudioPlayer } from './features/media/speed-audio-player.js';
import { clock } from './shared/time.js';
import { parseRoute, routeFor } from './shared/routes.js';
import { isRemoteClient, uploadsOnAdd } from './shared/client-mode.js';
import { uploadInChunks } from './shared/chunked-upload.js';
import { REMOTE_HINTS, UPLOAD_WAIT_MESSAGE, hintId, uploadMeta } from './shared/remote-texts.js';
import { createJobProgress } from './shared/job-progress.js';
import { forgetJob, recalledJobId, rememberJob, resumableJob } from './shared/job-resume.js';
import { createLibrarySave } from './features/library/library-save.js';
import { createLibraryView } from './features/library/library-view.js';
import { createImagesTool } from './features/images/images-tool.js';
import { validateTranscribeFile } from './features/transcribe/transcribe-file.js';
import { createTranscribeTool } from './features/transcribe/transcribe-tool.js';
import { collectTranscribeOptions, TRANSCRIBE_MODELS } from './features/transcribe/transcription.js';
import { createSubtitlesView } from './features/subtitles/subtitles-view.js';
import { createVocabularyView } from './features/vocabulary/vocabulary-view.js';
import { CONVERT_TOOLS, KIND_TOOLS, kindOfTool, readConvertKind, writeConvertKind } from './features/convert/convert-kind.js';
import { audioActionLabel, collectConvertAudioOptions, validateAudioFiles } from './features/convert/audio-convert.js';
import { collectConvertVideoOptions, validateVideoFile } from './features/convert/video-convert.js';
import { createAudioBatch, measureDuration } from './features/convert/audio-batch.js';
import { createConvertAudioControls } from './features/convert/audio-controls.js';
import { createConvertVideoControls } from './features/convert/video-controls.js';
import { scanMetadata } from './shared/metadata-scan.js';
import { mediaInfoSummary, metadataRow, summarizeScans } from './shared/metadata-texts.js';
import { createMetadataCard } from './shared/metadata-card.js';
import { SAME_ACTION, SAME_FORMAT_LABEL, sameBadge } from './shared/same-format.js';

const TOOL_INFO = {
  images: {
    label: 'Convertir',
    heading: 'Convertir archivos',
    intro: 'Cambia el formato de imágenes, audios y videos.',
    action: 'Convertir imágenes',
    progressLabel: 'Convirtiendo',
    format: options => options.format === 'same' ? SAME_FORMAT_LABEL : options.format.toUpperCase()
  },
  convert_audio: {
    label: 'Convertir',
    heading: 'Convertir archivos',
    intro: 'Cambia el formato de imágenes, audios y videos.',
    action: 'Convertir audios',
    progressLabel: 'Convirtiendo audios',
    format: options => options.format === 'same' ? SAME_FORMAT_LABEL : (options.format ?? 'mp3').toUpperCase()
  },
  convert_video: {
    label: 'Convertir',
    heading: 'Convertir archivos',
    intro: 'Cambia el formato de imágenes, audios y videos.',
    action: 'Convertir video',
    progressLabel: 'Convirtiendo video',
    format: options => options.format === 'same' ? SAME_FORMAT_LABEL : ({ mp4: 'MP4', webm: 'WebM', mov: 'MOV', mkv: 'MKV' })[options.format] ?? 'MP4'
  },
  audio: {
    label: 'Extraer audio',
    heading: 'Extraer el audio de un video',
    intro: 'Guarda el audio de un video como MP3, M4A, OPUS, FLAC o WAV.',
    action: 'Extraer audio',
    progressLabel: 'Extrayendo audio',
    format: options => (options.format ?? 'mp3').toUpperCase()
  },
  trim: {
    label: 'Recortar',
    heading: 'Recortar',
    intro: 'Marca un tramo para conservarlo o eliminarlo y guarda el video en su mismo formato.',
    action: 'Recortar video',
    progressLabel: 'Recortando video',
    format: (_options, files) => videoFormatName(files?.[0]?.file.name)
  },
  compress: {
    label: 'Comprimir video',
    heading: 'Comprimir video',
    intro: 'Reduce el peso de un video eligiendo una calidad o un tamaño objetivo.',
    action: 'Comprimir video',
    progressLabel: 'Comprimiendo video',
    format: (_options, files) => videoFormatName(files?.[0]?.file.name)
  },
  speed: {
    label: 'Cambiar velocidad',
    heading: 'Cambiar velocidad',
    intro: 'Acelera o ralentiza un video y elige qué pasa con su audio.',
    action: 'Cambiar velocidad',
    progressLabel: 'Cambiando velocidad',
    format: (_options, files) => videoFormatName(files?.[0]?.file.name)
  },
  speed_audio: {
    label: 'Cambiar velocidad',
    heading: 'Cambiar velocidad',
    intro: 'Acelera o ralentiza un audio y elige si conserva el tono.',
    action: 'Cambiar velocidad',
    progressLabel: 'Cambiando velocidad',
    format: options => options.format ? options.format.toUpperCase() : 'Audio'
  },
  trim_audio: {
    label: 'Recortar',
    heading: 'Recortar',
    intro: 'Marca un tramo para conservarlo o eliminarlo y guarda el audio en su mismo formato.',
    action: 'Recortar audio',
    progressLabel: 'Recortando audio',
    format: (_options, files) => files?.[0] ? (audioExtension(files[0].file.name) ?? 'audio').toUpperCase() : 'Audio'
  },
  transcribe: {
    label: 'Transcribir',
    heading: 'Transcribir',
    intro: 'Convierte un audio o un video en texto con Whisper, sin salir de este equipo.',
    action: 'Transcribir',
    format: () => 'TXT'
  }
};

const LIBRARY_INFO = {
  heading: 'Catálogos',
  intro: 'Ordena tus transcripciones por tema y haz preguntas sobre cada catálogo.'
};

const SUBTITLES_INFO = {
  heading: 'Subtitular video',
  intro: 'Transcribe un clip, corrige los subtítulos mirándolo y quémalos en la imagen.'
};

const VOCABULARY_INFO = {
  heading: 'Vocabulario',
  intro: 'Enseña a la app cómo se escriben tus nombres y corrige los que ya transcribió.'
};

const localStore = (() => { try { return localStorage; } catch { return null; } })();

const state = {
  images: {
    files: [], options: { format: 'png', quality: 85, size_mode: 'original', scale: 50, strip_metadata: true }, result: null, error: '', errorTone: 'error'
  },
  audio: { files: [], options: { format: 'mp3', quality: 'vbr' }, result: null, error: '', errorTone: 'error' },
  trim: { files: [], options: { start: 0, end: null }, result: null, error: '', errorTone: 'error' },
  compress: { files: [], options: { mode: 'quality', quality: 'medium', resolution: 'original', fps: 'original', remove_audio: false }, result: null, error: '', errorTone: 'error' },
  speed: { files: [], options: { speed: 2, audio: 'keep' }, result: null, error: '', errorTone: 'error' },
  speed_audio: { files: [], options: { speed: 2, audio: 'keep', format: null }, result: null, error: '', errorTone: 'error' },
  trim_audio: { files: [], options: { start: 0, end: null }, result: null, error: '', errorTone: 'error' },
  transcribe: { files: [], options: { model: 'small', language: 'es', skip_silence: true }, result: null, error: '', errorTone: 'error' },
  convert_audio: { files: [], options: { format: 'mp3', quality: 'vbr', channels: 'original', strip_metadata: true }, result: null, error: '', errorTone: 'error' },
  convert_video: { files: [], options: { format: 'mp4', quality: 'copy', strip_metadata: true }, result: null, error: '', errorTone: 'error' },
  activeJob: null,
  activeTool: KIND_TOOLS[readConvertKind(localStore)],
  view: 'tools'
};

const navButtons = [...document.querySelectorAll('[data-tool]')];
const libraryNav = document.querySelector('[data-library-nav]');
const toolsView = document.querySelector('#tools-view');
const libraryRoot = document.querySelector('#library-view');
const subtitlesNav = document.querySelector('[data-subtitles-nav]');
const subtitlesRoot = document.querySelector('#subtitles-view');
const vocabularyNav = document.querySelector('[data-vocabulary-nav]');
const vocabularyRoot = document.querySelector('#vocabulary-view');
const forms = new Map([...document.querySelectorAll('[data-tool-form]')].map(form => [form.dataset.toolForm, form]));
const imagesTool = createImagesTool({ form: forms.get('images') });
const audioControls = createAudioControls({ form: forms.get('audio'), clock, formatBytes });
const compressControls = createCompressControls({ form: forms.get('compress'), clock, formatBytes });
const speedControls = createSpeedControls({ form: forms.get('speed'), media: document.querySelector('#speed-video'), clock, formatBytes });
const speedAudioControls = createSpeedControls({ form: forms.get('speed_audio'), media: document.querySelector('#speed-audio-preview'), clock, formatBytes, kind: 'audio' });
const speedAudioPlayer = createSpeedAudioPlayer({
  root: forms.get('speed_audio').querySelector('[data-speed-audio-player]'),
  media: document.querySelector('#speed-audio-preview'),
  clock,
  onDuration: seconds => {
    const entry = state.speed_audio.files[0];
    if (!entry || !(seconds > 0)) return;
    entry.duration = seconds;
    renderFileList('speed_audio');
    render();
  }
});
const convertAudioControls = createConvertAudioControls({ form: forms.get('convert_audio'), clock, formatBytes });
const convertVideoControls = createConvertVideoControls({ form: forms.get('convert_video'), clock, formatBytes });
const metaCards = new Map(['images', 'convert_audio', 'convert_video'].map(tool => [tool, createMetadataCard({ root: forms.get(tool).querySelector('[data-meta-card]') })]));
const audioBatch = createAudioBatch({
  list: document.querySelector('#convert_audio-list'),
  player: document.querySelector('#convert-audio-player'),
  clock,
  formatBytes
});
const mediaControllers = new Map([
  ['trim', {
    element: document.querySelector('#trim-video'),
    previewWrap: document.querySelector('#trim-preview-wrap'),
    warning: document.querySelector('#preview-warning'),
    playButton: forms.get('trim').querySelector('[data-play-selection]'),
    previewFailed: false
  }],
  ['trim_audio', {
    element: document.querySelector('#trim-audio-preview'),
    previewWrap: document.querySelector('#trim-audio-preview-wrap'),
    warning: document.querySelector('#trim-audio-preview-warning'),
    playButton: forms.get('trim_audio').querySelector('[data-play-selection]'),
    previewFailed: false
  }]
]);
const audioPreview = {
  element: document.querySelector('#audio-video'),
  previewWrap: document.querySelector('#audio-preview-wrap'),
  warning: document.querySelector('#audio-preview-warning'),
  previewFailed: false,
  player: null
};
const compressPreview = {
  element: document.querySelector('#compress-video'),
  previewWrap: document.querySelector('#compress-preview-wrap'),
  warning: document.querySelector('#compress-preview-warning'),
  previewFailed: false,
  player: null
};
const speedPreview = {
  element: document.querySelector('#speed-video'),
  previewWrap: document.querySelector('#speed-preview-wrap'),
  warning: document.querySelector('#speed-preview-warning'),
  previewFailed: false,
  player: null
};
const convertVideoPreview = {
  element: document.querySelector('#convert-video-video'),
  previewWrap: document.querySelector('#convert-video-preview-wrap'),
  warning: document.querySelector('#convert-video-preview-warning'),
  previewFailed: false,
  player: null
};
const playerPreviews = new Map([['audio', audioPreview], ['compress', compressPreview], ['speed', speedPreview], ['convert_video', convertVideoPreview]]);
const previewControllers = new Map([...mediaControllers, ...playerPreviews]);
const infoRequests = new Map();
const EMPTY_OUTPUT_DETAIL = {
  trim: 'Mismo formato que el original · Recodificación del resultado.',
  trim_audio: 'Mismo formato que el original · Recodificación del resultado.'
};
const globalStatus = document.querySelector('#global-status');
const jobProgress = createJobProgress(document.querySelector('#job-progress'));
const jobCancelButton = document.querySelector('#job-cancel');
const transcribeTool = createTranscribeTool({
  jobProgress,
  form: forms.get('transcribe'),
  requestRender: () => render(),
  fetchSegments: (id, after) => fetchTranscript(id, after),
  fetchHardware: fetchTranscribeHardware,
  cancelJob,
  showError: message => setError('transcribe', message),
  onDuration: seconds => {
    const entry = state.transcribe.files[0];
    if (!entry || !(seconds > 0)) return;
    entry.duration = seconds;
    renderFileList('transcribe');
    render();
  }
});
const libraryView = createLibraryView({
  root: libraryRoot,
  audio: document.querySelector('#library-audio'),
  dialog: document.querySelector('#library-confirm'),
  menu: document.querySelector('#library-menu'),
  iconPopover: document.querySelector('#library-icon-popover')
});
const vocabularyView = createVocabularyView({ root: vocabularyRoot, audio: document.querySelector('#vocabulary-audio') });
const librarySave = createLibrarySave({ onOpen: target => showLibrary(target) });

let pickingFile = false;
const NATIVE_PICKER_TOOLS = new Set(['audio', 'trim', 'compress', 'speed', 'speed_audio', 'trim_audio', 'transcribe', 'convert_video']);
const remoteClient = isRemoteClient(location.hostname);
const uploadApi = { createUpload, sendUploadChunk, fetchUploadStatus };
const subtitlesView = createSubtitlesView({
  root: subtitlesRoot,
  dialog: document.querySelector('#subtitles-dialog'),
  menu: document.querySelector('#subtitles-menu'),
  remote: remoteClient,
  storage: sessionStorage,
  optionsStorage: localStore,
  models: TRANSCRIBE_MODELS,
  formatBytes,
  validateVideo: file => validateVideoFile(file, MAX_VIDEO_BYTES),
  dropChoice
});

function isMediaTool(tool) {
  return mediaControllers.has(tool);
}

let imageRefreshFrame = 0;

function scheduleImageRefresh() {
  if (imageRefreshFrame) return;
  imageRefreshFrame = requestAnimationFrame(() => {
    imageRefreshFrame = 0;
    renderFileList('images');
    render();
  });
}

function makeEntry(file, withPreview = false) {
  const entry = { file, url: withPreview ? URL.createObjectURL(file) : null, width: null, height: null };
  if (entry.url && file.type.startsWith('image/')) {
    const probe = new Image();
    probe.onload = () => {
      entry.width = probe.naturalWidth;
      entry.height = probe.naturalHeight;
      if (state.images.files.includes(entry)) scheduleImageRefresh();
    };
    probe.src = entry.url;
  }
  return entry;
}

function releaseEntry(entry) {
  if (entry?.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url);
  entry?.upload?.controller.abort();
  if (entry?.uploadToken) deleteUpload(entry.uploadToken).catch(() => {});
  if (entry) {
    entry.upload = null;
    entry.uploadToken = null;
  }
}

function scanEntry(tool, entry) {
  entry.scan = null;
  scanMetadata(entry.file)
    .then(result => { entry.scan = result; }, () => { entry.scan = { error: true }; })
    .then(() => { if (state[tool].files.includes(entry)) render(); });
}

function metadataSummary(tool) {
  const files = state[tool].files;
  if (tool !== 'convert_video') return summarizeScans(files.map(entry => entry.scan ?? null));
  return mediaInfoSummary(files[0]);
}

function clearResult(tool) {
  state[tool].result = null;
}

function readRawOptions(tool) {
  const form = forms.get(tool);
  if (tool === 'images') {
    state.images.options = {
      format: form.elements.format.value,
      quality: form.elements.quality.value,
      size_mode: form.elements.format.value !== 'same' && form.elements.resize.checked ? 'scale' : 'original',
      scale: form.elements.scale.value,
      strip_metadata: form.elements.format.value === 'same' || form.elements.strip_metadata.checked
    };
  } else if (tool === 'audio') {
    state.audio.options = collectAudioOptions(form);
  } else if (tool === 'convert_audio') {
    state.convert_audio.options = collectConvertAudioOptions(form);
  } else if (tool === 'convert_video') {
    state.convert_video.options = collectConvertVideoOptions(form);
  } else if (tool === 'transcribe') {
    state.transcribe.options = {
      model: form.elements.model.value,
      language: form.elements.language.value,
      skip_silence: form.elements.skip_silence.checked
    };
  } else if (isMediaTool(tool)) {
    state[tool].options = {
      start: form.elements.start.value,
      end: form.elements.end.value,
      mode: form.elements.mode.value
    };
  }
}

function setError(tool, message, invalidNames = [], tone = 'error') {
  const toolState = state[tool];
  toolState.error = message;
  toolState.errorTone = tone;
  const form = forms.get(tool);
  form.querySelectorAll('[aria-invalid="true"]').forEach(field => field.removeAttribute('aria-invalid'));
  invalidNames.forEach(name => form.elements[name]?.setAttribute('aria-invalid', 'true'));
  render();
}

function entryMeta(entry, tool) {
  const details = [formatBytes(entry.file.size)];
  if (entry.width && entry.height) details.unshift(`${entry.width} × ${entry.height} px`);
  if ((tool === 'transcribe' || tool === 'trim_audio' || tool === 'speed_audio') && entry.duration > 0) details.push(clock(entry.duration));
  return details.join(' · ');
}

function renderFileList(tool) {
  if (tool === 'images') {
    imagesTool.renderFiles(state.images.files);
    const imagesDrop = document.querySelector('[data-drop-zone="images"]');
    imagesDrop.classList.toggle('has-files', state.images.files.length > 0);
    return;
  }
  if (tool === 'convert_audio') {
    audioBatch.render(state.convert_audio.files);
    document.querySelector('[data-drop-zone="convert_audio"]').classList.toggle('has-files', state.convert_audio.files.length > 0);
    return;
  }
  const list = document.querySelector(`#${tool}-list`);
  if (!list) return;
  list.replaceChildren();
  for (const entry of state[tool].files) {
    const item = document.createElement('li');
    item.className = 'file-item';
    const thumb = document.createElement('span');
    thumb.className = 'file-thumb';
    thumb.textContent = entry.file.name.split('.').pop().toUpperCase();
    thumb.setAttribute('aria-hidden', 'true');
    const copy = document.createElement('span');
    copy.className = 'file-copy';
    const name = document.createElement('strong');
    name.textContent = entry.file.name;
    name.title = entry.file.name;
    const meta = document.createElement('small');
    meta.className = 'file-meta';
    meta.textContent = entry.upload ? uploadMeta(entry.upload, formatBytes) : entryMeta(entry, tool);
    meta.classList.toggle('is-failed', entry.upload?.state === 'failed');
    if (entry.upload?.state === 'failed') {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'text-button';
      retry.dataset.retryUpload = tool;
      retry.textContent = 'Reintentar';
      meta.append(retry);
    }
    copy.append(name);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-file';
    remove.dataset.removeFile = tool;
    remove.dataset.entryIndex = String(state[tool].files.indexOf(entry));
    remove.setAttribute('aria-label', `Quitar ${entry.file.name}`);
    copy.append(meta);
    if (entry.upload?.state === 'uploading') {
      const track = document.createElement('span');
      track.className = 'upload-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', 'Subida');
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      const fill = document.createElement('span');
      fill.className = 'upload-fill';
      paintUploadProgress(track, fill, entry.upload);
      track.append(fill);
      copy.append(track);
    }
    remove.textContent = 'Quitar';
    item.append(thumb, copy);
    item.append(remove);
    list.append(item);
  }
  const clearButton = document.querySelector(`[data-clear="${tool}"]`);
  if (clearButton) clearButton.hidden = state[tool].files.length === 0;
  const drop = document.querySelector(`[data-drop-zone="${tool}"]`);
  if (drop) drop.classList.toggle('has-files', state[tool].files.length > 0);
  const media = previewControllers.get(tool);
  if (media) {
    media.previewWrap.classList.toggle('is-hidden', state[tool].files.length === 0);
    if (!state[tool].files.length) media.warning.classList.add('is-hidden');
  }
}

function resultExtension(fileName) {
  const extension = fileName?.split('.').pop();
  return extension ? extension.toUpperCase() : '—';
}

function renderSummary() {
  renderGenericSummary();
  transcribeTool.renderRail(state.activeTool, state[state.activeTool]);
  if (state.activeTool !== 'transcribe') jobProgress.setVisible(state.activeJob?.tool === state.activeTool);
  renderJobCancel();
  librarySave.render(state.activeTool === 'transcribe' ? state.transcribe.result?.job_id ?? null : null);
}

function renderJobCancel() {
  const active = state.activeJob;
  jobCancelButton.hidden = !active?.id || active.tool === 'transcribe' || active.tool !== state.activeTool;
  jobCancelButton.disabled = Boolean(active?.cancelling);
  jobCancelButton.textContent = active?.cancelling ? 'Cancelando…' : 'Cancelar';
}

function renderGenericSummary() {
  const tool = state.activeTool;
  const toolState = state[tool];
  const result = toolState.result;
  const selected = toolState.files;
  const noun = tool === 'convert_audio' ? 'audios' : 'imágenes';
  const badge = document.querySelector('#result-badge');
  const name = document.querySelector('#result-name');
  const meta = document.querySelector('#result-meta');
  const format = document.querySelector('#result-format');
  const detailLabel = document.querySelector('#result-detail-label');
  const detail = document.querySelector('#result-detail');
  const note = document.querySelector('#result-note');
  const download = document.querySelector('#download-link');
  const metadataRowElement = document.querySelector('#result-metadata-row');
  metadataRowElement.hidden = !CONVERT_TOOLS.has(tool);
  const optionsUnknown = result ? result.resumed === true : state.activeJob?.tool === tool && state.activeJob.resumed === true;
  document.querySelector('#result-metadata').textContent = metadataRow(
    Boolean(result) || selected.length > 0 || state.activeJob?.tool === tool,
    optionsUnknown ? null : toolState.options.strip_metadata !== false
  );

  if (result) {
    badge.textContent = resultExtension(result.filename);
    name.textContent = result.filename || 'Resultado listo';
    meta.textContent = result.message || 'El archivo está listo para descargar.';
    format.textContent = resultExtension(result.filename);
    detailLabel.textContent = 'Estado';
    detail.textContent = 'Procesamiento completado';
    note.textContent = 'El archivo estará disponible temporalmente durante una hora.';
    download.href = result.download_url;
    download.classList.remove('is-hidden');
    return;
  }

  download.removeAttribute('href');
  download.classList.add('is-hidden');
  if (state.activeJob?.tool === tool) {
    badge.textContent = '…';
    const resumed = state.activeJob.resumed;
    name.textContent = resumed ? 'Trabajo en curso' : selected.length === 1 ? selected[0].file.name : `${selected.length} ${noun}`;
    meta.textContent = 'Procesando en este equipo.';
    format.textContent = resumed ? '—' : TOOL_INFO[tool].format(toolState.options, toolState.files);
    detailLabel.textContent = 'Estado';
    detail.textContent = 'En procesamiento';
    note.textContent = 'Puedes cambiar de herramienta; el resultado se guardará aquí.';
  } else if (selected.length) {
    badge.textContent = toolState.options.format === 'same' ? sameBadge(selected.map(entry => entry.file.name)) : TOOL_INFO[tool].format(toolState.options, toolState.files);
    name.textContent = selected.length === 1 ? selected[0].file.name : `${selected.length} ${noun} ${noun === 'audios' ? 'seleccionados' : 'seleccionadas'}`;
    meta.textContent = selected.length === 1 ? entryMeta(selected[0]) : `${selected.length} archivos · ${formatBytes(selected.reduce((sum, entry) => sum + entry.file.size, 0))}`;
    format.textContent = TOOL_INFO[tool].format(toolState.options, toolState.files);
    detailLabel.textContent = 'Estado';
    detail.textContent = toolState.error ? 'Revisa los datos' : 'Listo para procesar';
    note.textContent = 'El archivo original se mantiene intacto.';
  } else {
    badge.textContent = '—';
    name.textContent = 'Sin resultado';
    meta.textContent = 'Completa una herramienta para ver el archivo.';
    format.textContent = '—';
    detailLabel.textContent = 'Estado';
    detail.textContent = 'Esperando archivos';
    note.textContent = 'El resultado se conservará temporalmente durante una hora.';
  }
}

function mediaDetails(entry) {
  const info = entry?.info ?? {};
  return {
    ...info,
    width: entry?.width ?? info.width,
    height: entry?.height ?? info.height,
    duration: entry?.duration ?? info.duration
  };
}

function rememberSpeedAudioFormat(entry) {
  state.speed_audio.options = { ...state.speed_audio.options, format: audioExtension(entry.file.name) };
}

function estimateLabel(bytes) {
  return bytes ? `≈ ${formatBytes(bytes)}` : '—';
}

function renderMediaDetails(tool) {
  const form = forms.get(tool);
  const entry = state[tool].files[0];
  const details = mediaDetails(entry);
  const detail = form.querySelector('[data-output-detail]');
  if (tool === 'audio') {
    audioControls.render(entry, details);
    return;
  }
  if (tool === 'compress') {
    compressControls.render(entry, details);
    return;
  }
  if (tool === 'speed') {
    speedControls.render(entry, details);
    return;
  }
  if (tool === 'speed_audio') {
    speedAudioControls.render(entry, details);
    return;
  }
  if (tool === 'convert_video') {
    convertVideoControls.render(entry, details);
    return;
  }
  const output = entry ? mediaControllers.get(tool).editor.outputSeconds() : 0;
  const size = tool === 'trim'
    ? estimateTrimVideoBytes(entry?.file.size, details.duration, output)
    : estimateTrimAudioBytes(entry?.file.name, entry?.file.size, details.duration, output);
  form.querySelector('[data-trim-size]').textContent = estimateLabel(entry ? size : null);
  form.querySelector('[data-output-badge]').textContent = tool === 'trim'
    ? (entry ? videoFormatName(entry.file.name) : 'Video')
    : (entry ? (audioExtension(entry.file.name) ?? 'audio').toUpperCase() : 'Audio');
  if (!entry) detail.textContent = EMPTY_OUTPUT_DETAIL[tool];
  else detail.textContent = tool === 'trim' ? videoOutputDetail(details, entry.file.name) : trimAudioOutputDetail(details, audioFormatLabel(entry.file.name));
}

function renderCompressProblem() {
  const entry = state.compress.files[0];
  const problem = entry && !state.compress.error ? compressControls.problem(entry, mediaDetails(entry)) : null;
  if (!problem) return;
  const form = forms.get('compress');
  const feedback = form.querySelector('.form-feedback');
  feedback.textContent = problem.message;
  feedback.classList.toggle('is-info', problem.tone === 'info');
  if (problem.tone === 'error') form.querySelector('.primary-button').disabled = true;
}

function renderSpeedProblem(tool, controls) {
  const entry = state[tool].files[0];
  const problem = entry && !state[tool].error ? controls.problem(entry) : null;
  if (!problem) return;
  const form = forms.get(tool);
  const feedback = form.querySelector('.form-feedback');
  feedback.textContent = problem.message;
  feedback.classList.toggle('is-info', problem.tone === 'info');
  form.querySelector('.primary-button').disabled = true;
}

async function loadMediaInfo(tool, entry) {
  infoRequests.get(tool)?.abort();
  infoRequests.delete(tool);
  if (!entry?.localToken) return;
  const controller = new AbortController();
  infoRequests.set(tool, controller);
  try {
    entry.info = await fetchLocalInfo(tool, entry.localToken, controller.signal);
  } catch (error) {
    if (error?.name !== 'AbortError' && state[tool].files[0] === entry) {
      entry.infoFailed = true;
      render();
    }
    return;
  } finally {
    if (infoRequests.get(tool) === controller) infoRequests.delete(tool);
  }
  if (!entry.info || typeof entry.info !== 'object') {
    entry.infoFailed = true;
    if (state[tool].files[0] === entry) render();
    return;
  }
  entry.width ??= entry.info.width;
  entry.height ??= entry.info.height;
  if (state[tool].files[0] === entry) {
    renderFileList(tool);
    render();
  }
}

function rememberVideoSize(tool, media) {
  const entry = state[tool].files[0];
  if (!entry) return;
  entry.duration = Number(media.duration);
  if (media.videoWidth && media.videoHeight) {
    entry.width = media.videoWidth;
    entry.height = media.videoHeight;
  }
  renderFileList(tool);
}

function resetPlayerPreview(tool, sourceUrl = null) {
  const preview = playerPreviews.get(tool);
  const media = preview.element;
  media.pause();
  preview.previewFailed = false;
  preview.player.reset();
  media.removeAttribute('src');
  if (sourceUrl) media.src = sourceUrl;
  media.load();
  preview.warning.classList.add('is-hidden');
}

function failPlayerPreview(tool) {
  const preview = playerPreviews.get(tool);
  preview.previewFailed = true;
  preview.player.reset();
  preview.warning.classList.remove('is-hidden');
  render();
}

function imageSummaryOptions(form) {
  return {
    format: form.elements.format.value,
    quality: Number(form.elements.quality.value),
    size_mode: form.elements.format.value !== 'same' && form.elements.resize.checked ? 'scale' : 'original',
    scale: Number(form.elements.scale.value),
    strip_metadata: form.elements.format.value === 'same' || form.elements.strip_metadata.checked
  };
}

function render() {
  const tool = state.activeTool;
  const active = state.activeJob;
  const inLibrary = state.view === 'library';
  const inSubtitles = state.view === 'subtitles';
  const inVocabulary = state.view === 'vocabulary';
  const inTools = state.view === 'tools';
  const info = inLibrary ? LIBRARY_INFO : inSubtitles ? SUBTITLES_INFO : inVocabulary ? VOCABULARY_INFO : TOOL_INFO[tool];
  document.querySelector('#page-heading').textContent = info.heading;
  document.querySelector('#page-intro').textContent = info.intro;
  toolsView.hidden = !inTools;
  libraryRoot.hidden = !inLibrary;
  subtitlesRoot.hidden = !inSubtitles;
  vocabularyRoot.hidden = !inVocabulary;
  navButtons.forEach(button => {
    const current = button.dataset.tool === 'convert' ? CONVERT_TOOLS.has(tool) : button.dataset.tool === 'speed' ? SPEED_TOOLS.has(tool) : button.dataset.tool === 'trim' ? TRIM_TOOLS.has(tool) : button.dataset.tool === tool;
    if (inTools && current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (inLibrary) libraryNav.setAttribute('aria-current', 'page');
  else libraryNav.removeAttribute('aria-current');
  if (inSubtitles) subtitlesNav.setAttribute('aria-current', 'page');
  else subtitlesNav.removeAttribute('aria-current');
  if (inVocabulary) vocabularyNav.setAttribute('aria-current', 'page');
  else vocabularyNav.removeAttribute('aria-current');
  forms.forEach((form, key) => {
    form.classList.toggle('is-hidden', key !== tool);
    const feedback = form.querySelector('.form-feedback');
    const uploading = state[key].files.some(entry => entry.upload?.state === 'uploading');
    feedback.textContent = state[key].error || (uploading ? UPLOAD_WAIT_MESSAGE : '');
    feedback.classList.toggle('is-info', state[key].errorTone === 'info');
    if (uploading && !state[key].error) feedback.classList.add('is-info');
    const processButton = form.querySelector('.primary-button');
    const editor = mediaControllers.get(key)?.editor;
    const same = form.elements.format?.value === 'same';
    processButton.textContent = key === 'images'
      ? imagesTool.actionLabel(state.images.files.length, same)
      : key === 'convert_audio'
        ? audioActionLabel(state.convert_audio.files.length, same)
        : key === 'convert_video' && same
          ? SAME_ACTION
          : editor && form.elements.mode.value === 'delete' ? 'Eliminar selección' : TOOL_INFO[key].action;
    processButton.disabled = state[key].files.length === 0 || state[key].files.some(entry => entry.upload) || Boolean(active) || pickingFile || Boolean(editor?.coversWholeFile());
    form.querySelectorAll('input:not([data-transcript-control]):not([name="kind"]), select, [data-choose], [data-clear], [data-remove-file], [data-play-selection], [data-time-range], [data-media-toggle]').forEach(control => {
      control.disabled = isControlDisabled(control, active, previewControllers.get(key)) || (pickingFile && control.matches('[data-choose]'));
    });
  });
  imagesTool.renderSummary(state.images.files, imageSummaryOptions(forms.get('images')));
  imagesTool.setDisabled(Boolean(active));
  audioControls.setDisabled(Boolean(active));
  compressControls.setDisabled(Boolean(active));
  speedControls.setDisabled(Boolean(active));
  speedAudioControls.setDisabled(Boolean(active));
  speedAudioPlayer.setDisabled(Boolean(active));
  convertAudioControls.setDisabled(Boolean(active));
  convertVideoControls.setDisabled(Boolean(active));
  convertAudioControls.render(state.convert_audio.files);
  ['audio', 'trim', 'trim_audio', 'compress', 'speed', 'speed_audio', 'convert_video'].forEach(renderMediaDetails);
  metaCards.forEach((card, key) => {
    const form = forms.get(key);
    const locked = form.elements.format.value === 'same';
    card.render(locked || form.elements.strip_metadata.checked, metadataSummary(key), state[key].files.length, locked);
  });
  renderCompressProblem();
  renderSpeedProblem('speed', speedControls);
  renderSpeedProblem('speed_audio', speedAudioControls);
  transcribeTool.render(active);
  if (active) {
    const label = TOOL_INFO[active.tool].label;
    globalStatus.textContent = active.tool === 'transcribe'
      ? 'Transcribiendo. Si cierras o recargas esta página, la transcripción se cancelará.'
      : active.id
        ? `Procesando ${label}. Si recargas esta página, el trabajo continuará y podrás retomarlo.`
        : `Procesando ${label}. Si recargas esta página ahora, se cancelará la subida.`;
  } else {
    globalStatus.textContent = '';
  }
  renderSummary();
}

const GROUP_TOOLS = {
  convert: () => KIND_TOOLS[readConvertKind(localStore)],
  trim: () => TRIM_KIND_TOOLS[readTrimKind(localStore)],
  speed: () => SPEED_KIND_TOOLS[readSpeedKind(localStore)]
};
let routeMode = 'push';

function syncRoute() {
  const path = routeFor(state.view, state.activeTool);
  if (!path || location.pathname === path) return;
  if (routeMode === 'replace') history.replaceState(null, '', path);
  else history.pushState(null, '', path);
}

function rememberKind(tool) {
  writeConvertKind(localStore, kindOfTool(tool));
  writeSpeedKind(localStore, speedKindOfTool(tool));
  writeTrimKind(localStore, trimKindOfTool(tool));
}

function replacingRoute(show) {
  routeMode = 'replace';
  try {
    show();
  } finally {
    routeMode = 'push';
  }
}

function applyRoute(pathname) {
  const route = parseRoute(pathname) ?? { view: 'tools', group: 'convert' };
  replacingRoute(() => {
    if (route.view === 'library') showLibrary();
    else if (route.view === 'subtitles') showSubtitles();
    else if (route.view === 'vocabulary') showVocabulary();
    else {
      const tool = route.tool ?? GROUP_TOOLS[route.group]();
      rememberKind(tool);
      setActiveTool(tool);
    }
  });
}

function setActiveTool(tool) {
  if (!TOOL_INFO[tool]) return;
  const cameFromLibrary = state.view === 'library';
  if (tool !== 'convert_audio') audioBatch.stop();
  if (tool !== 'speed_audio') speedAudioPlayer.pause();
  state.activeTool = tool;
  state.view = 'tools';
  libraryView.hide();
  subtitlesView.hide();
  vocabularyView.hide();
  render();
  if (cameFromLibrary && tool === 'transcribe') librarySave.refresh();
  syncRoute();
}

function showLibrary(target = null) {
  transcribeTool.pause();
  audioBatch.stop();
  speedAudioPlayer.pause();
  state.view = 'library';
  subtitlesView.hide();
  vocabularyView.hide();
  render();
  if (target) libraryView.open(target);
  else libraryView.show();
  syncRoute();
}

function showSubtitles() {
  transcribeTool.pause();
  audioBatch.stop();
  speedAudioPlayer.pause();
  state.view = 'subtitles';
  libraryView.hide();
  vocabularyView.hide();
  render();
  subtitlesView.show();
  syncRoute();
}

function showVocabulary() {
  transcribeTool.pause();
  audioBatch.stop();
  speedAudioPlayer.pause();
  state.view = 'vocabulary';
  libraryView.hide();
  subtitlesView.hide();
  render();
  vocabularyView.show();
  syncRoute();
}

function validateMediaFile(tool, file) {
  if (tool === 'transcribe') return validateTranscribeFile(file);
  if (tool === 'speed_audio' || tool === 'trim_audio') {
    if (!audioExtension(file.name)) return AUDIO_EXTENSION_MESSAGE;
    return file.size > MAX_MEDIA_BYTES ? 'El archivo supera el límite de 5 GiB.' : '';
  }
  return validateVideoFile(file, MAX_VIDEO_BYTES);
}

function resetMedia(tool, sourceUrl = null) {
  const media = mediaControllers.get(tool);
  if (!media) return;
  media.element.pause();
  media.previewFailed = false;
  const form = forms.get(tool);
  form.elements.mode.value = 'keep';
  media.editor.reset();
  media.element.removeAttribute('src');
  if (sourceUrl) media.element.src = sourceUrl;
  media.element.load();
  media.warning.classList.add('is-hidden');
  form.elements.start.value = '00:00:00.000';
  form.elements.end.value = '00:00:00.000';
  media.playButton.disabled = true;
  state[tool].options = { start: '00:00:00.000', end: '00:00:00.000', mode: 'keep' };
}

function addFiles(tool, fileList) {
  if (state.activeJob) return;
  const files = [...fileList];
  if (!files.length) return;
  const toolState = state[tool];
  let accepted = [];
  let errors = [];
  if (tool === 'images') {
    const existingBytes = toolState.files.reduce((total, entry) => total + entry.file.size, 0);
    ({ accepted, errors } = validateImageFiles(files, toolState.files.length, existingBytes));
    accepted.forEach(file => {
      const entry = makeEntry(file, true);
      toolState.files.push(entry);
      scanEntry('images', entry);
    });
  } else if (tool === 'convert_audio') {
    const existingBytes = toolState.files.reduce((total, entry) => total + entry.file.size, 0);
    ({ accepted, errors } = validateAudioFiles(files, toolState.files.length, existingBytes));
    accepted.forEach(file => {
      const entry = makeEntry(file, true);
      toolState.files.push(entry);
      scanEntry('convert_audio', entry);
      measureDuration(entry, () => {
        if (!state.convert_audio.files.includes(entry)) return;
        renderFileList('convert_audio');
        render();
      });
    });
  } else {
    const file = files.at(-1);
    const error = validateMediaFile(tool, file);
    if (files.length > 1) errors.push(tool === 'transcribe' ? 'Selecciona un solo archivo.' : tool === 'trim_audio' || tool === 'speed_audio' ? 'Selecciona un solo archivo de audio.' : 'Selecciona un solo video.');
    if (!error && files.length === 1) accepted = [file];
    else if (error) errors.push(error);
    if (accepted.length) {
      toolState.files.forEach(releaseEntry);
      const entry = makeEntry(file, isMediaTool(tool) || tool === 'transcribe' || tool === 'speed_audio' || playerPreviews.has(tool));
      toolState.files = [entry];
      if (isMediaTool(tool)) resetMedia(tool, entry.url);
      if (tool === 'transcribe') transcribeTool.setAudio(entry.url, entry);
      if (tool === 'speed_audio') {
        rememberSpeedAudioFormat(entry);
        speedAudioPlayer.setSource(entry.url, entry);
      }
      if (playerPreviews.has(tool)) resetPlayerPreview(tool, entry.url);
      if (previewControllers.has(tool)) loadMediaInfo(tool, entry);
      if (uploadsOnAdd(tool, remoteClient, NATIVE_PICKER_TOOLS)) startUpload(tool, entry);
    }
  }
  if (accepted.length) clearResult(tool);
  setError(tool, errors.join(' '));
  renderFileList(tool);
  render();
}

function clearFiles(tool) {
  state[tool].files.forEach(releaseEntry);
  state[tool].files = [];
  state[tool].error = '';
  clearResult(tool);
  const input = forms.get(tool).querySelector('.file-input');
  if (input) input.value = '';
  if (isMediaTool(tool)) resetMedia(tool);
  if (playerPreviews.has(tool)) resetPlayerPreview(tool);
  if (previewControllers.has(tool)) loadMediaInfo(tool, null);
  if (tool === 'transcribe') transcribeTool.reset();
  if (tool === 'speed_audio') speedAudioPlayer.reset();
  renderFileList(tool);
  render();
}

function syncOptionChange(tool) {
  readRawOptions(tool);
  if (tool !== 'transcribe') clearResult(tool);
  if (isMediaTool(tool) && state[tool].error) {
    try {
      collectTrimOptions(forms.get(tool));
      state[tool].error = '';
      forms.get(tool).querySelectorAll('[aria-invalid="true"]').forEach(field => field.removeAttribute('aria-invalid'));
    } catch {
    }
  } else {
    state[tool].error = '';
    forms.get(tool).querySelectorAll('[aria-invalid="true"]').forEach(field => field.removeAttribute('aria-invalid'));
  }
  if (tool === 'images') updateImageOptionVisibility(forms.get('images'));
  render();
}

async function chooseLocalFile(tool) {
  if (state.activeJob || pickingFile) return;
  pickingFile = true;
  render();
  try {
    const picked = await pickLocalFile(tool);
    if (picked.cancelled || state.activeJob) return;
    const entry = { ...makeEntry({ name: picked.name, size: picked.size }), localToken: picked.token };
    if (previewControllers.has(tool) || tool === 'speed_audio') entry.url = localPreviewUrl(tool, picked.token);
    state[tool].files.forEach(releaseEntry);
    state[tool].files = [entry];
    if (isMediaTool(tool)) resetMedia(tool, entry.url);
    if (playerPreviews.has(tool)) resetPlayerPreview(tool, entry.url);
    if (tool === 'transcribe') transcribeTool.setAudio(localPreviewUrl(tool, picked.token), entry);
    if (tool === 'speed_audio') {
      rememberSpeedAudioFormat(entry);
      speedAudioPlayer.setSource(entry.url, entry);
    }
    loadMediaInfo(tool, entry);
    clearResult(tool);
    setError(tool, '');
    renderFileList(tool);
  } catch (error) {
    setError(tool, error instanceof APIError ? error.message : 'No se pudo abrir el selector de archivos.');
  } finally {
    pickingFile = false;
    render();
  }
}

async function startUpload(tool, entry, resume = null) {
  const controller = new AbortController();
  entry.upload = { state: 'uploading', received: resume ? entry.upload?.received ?? 0 : 0, size: entry.file.size, chunkSize: resume?.chunkSize ?? null, controller };
  setError(tool, '');
  renderFileList(tool);
  try {
    const token = await uploadInChunks({
      file: entry.file,
      tool,
      api: uploadApi,
      resume,
      signal: controller.signal,
      onToken: info => {
        if (entry.upload?.controller !== controller) {
          deleteUpload(info.token).catch(() => {});
          return;
        }
        entry.uploadToken = info.token;
        entry.upload.chunkSize = info.chunkSize;
      },
      onProgress: received => {
        if (entry.upload?.controller !== controller) return;
        entry.upload.received = received;
        renderUploadProgress(tool, entry);
      }
    });
    if (entry.upload?.controller !== controller) return;
    entry.upload = null;
    entry.localToken = token;
    if (state[tool].files[0] === entry) {
      loadMediaInfo(tool, entry);
      const editor = mediaControllers.get(tool);
      if (tool === 'trim_audio' && Number(editor.element.duration) > 0) editor.editor.loadVisuals(entry);
      if (tool === 'transcribe') transcribeTool.reloadWave(entry);
      if (tool === 'speed_audio') speedAudioPlayer.reloadWave(entry);
    }
  } catch (error) {
    if (entry.upload?.controller !== controller || error?.name === 'AbortError') return;
    entry.upload.state = 'failed';
    if (error?.status === 404) entry.uploadToken = null;
    setError(tool, error instanceof APIError ? error.message : 'No se pudo subir el archivo.');
  }
  renderFileList(tool);
  render();
}

function renderUploadProgress(tool, entry) {
  const list = document.querySelector(`#${tool}-list`);
  const meta = list?.querySelector('.file-meta');
  const track = list?.querySelector('.upload-track');
  const fill = list?.querySelector('.upload-fill');
  if (meta) meta.textContent = uploadMeta(entry.upload, formatBytes);
  if (track && fill) paintUploadProgress(track, fill, entry.upload);
}

function paintUploadProgress(track, fill, upload) {
  const percent = upload.size ? upload.received / upload.size * 100 : 0;
  fill.style.width = `${percent}%`;
  track.setAttribute('aria-valuenow', String(Math.round(percent)));
}

async function processTool(tool) {
  const toolState = state[tool];
  const form = forms.get(tool);
  if (state.activeJob || pickingFile || toolState.files.length === 0 || toolState.files.some(entry => entry.upload)) return;
  setError(tool, '');
  let options;
  try {
    options = tool === 'images'
      ? collectImageOptions(form)
      : tool === 'audio'
        ? collectAudioOptions(form)
        : tool === 'compress'
          ? collectCompressOptions(form, mediaDetails(toolState.files[0]))
          : tool === 'speed'
            ? collectSpeedOptions(form, mediaDetails(toolState.files[0]))
            : tool === 'speed_audio'
              ? collectSpeedAudioOptions(form)
            : tool === 'convert_audio'
              ? collectConvertAudioOptions(form)
              : tool === 'convert_video'
                ? collectConvertVideoOptions(form)
                : tool === 'transcribe'
                  ? collectTranscribeOptions(form)
                  : collectTrimOptions(form);
  } catch (error) {
    const invalid = isMediaTool(tool)
      ? ['start', 'end']
      : tool === 'images'
        ? [toolState.options.size_mode === 'scale' ? 'scale' : 'quality']
        : tool === 'compress' ? ['target_mib'] : tool === 'speed' || tool === 'speed_audio' ? ['speed'] : [];
    setError(tool, error.message, invalid);
    return;
  }
  const problem = tool === 'compress' ? compressControls.problem(toolState.files[0], mediaDetails(toolState.files[0])) : null;
  if (problem?.tone === 'error') {
    setError(tool, problem.message, ['target_mib']);
    return;
  }
  const operation = {
    tool,
    files: toolState.files.map(entry => entry.file),
    options: structuredClone(options),
    localToken: toolState.files[0]?.localToken ?? null,
    controller: new AbortController(),
    id: null
  };
  state.activeJob = operation;
  previewControllers.forEach(({ element }) => element.pause());
  toolState.options = structuredClone(options);
  clearResult(tool);
  if (tool === 'transcribe') transcribeTool.begin();
  else jobProgress.begin(TOOL_INFO[tool].progressLabel, 'Preparando el archivo.');
  render();
  try {
    const submitted = operation.localToken
      ? await submitLocalJob(operation.tool, operation.localToken, operation.options)
      : await submitJob(operation.tool, operation.files, operation.options);
    operation.id = submitted.id;
    if (tool === 'transcribe') transcribeTool.setJob(submitted.id);
    else rememberJob(sessionStorage, submitted.id);
    render();
    await followJob(operation);
  } catch (error) {
    failOperation(operation, error);
  } finally {
    finishOperation(operation);
  }
}

async function followJob(operation) {
  const { tool } = operation;
  const toolState = state[tool];
  const completed = await waitForJob(operation.id, async update => {
    if (update.status !== 'processing') operation.terminal = true;
    if (update.status !== 'processing' || state.activeJob !== operation) return;
    if (tool === 'transcribe') await transcribeTool.update(update);
    else jobProgress.update(update.progress ?? 0, update.progress_detail);
    renderSummary();
  }, operation.controller.signal);
  if (state.activeJob === operation) {
    toolState.result = tool === 'transcribe'
      ? await transcribeTool.complete(completed)
      : {
        filename: completed.filename,
        download_url: completed.download_url,
        message: completed.message || 'Archivo listo para descargar.',
        resumed: operation.resumed === true
      };
    toolState.error = '';
  }
}

function failOperation(operation, error) {
  if (error?.status === 404) operation.terminal = true;
  const { tool } = operation;
  if (error?.name !== 'AbortError' && state.activeJob === operation) {
    const transcribeMessage = tool === 'transcribe' ? transcribeTool.fail(error) : null;
    setError(tool, transcribeMessage ?? (error instanceof APIError ? error.message : (error?.message || 'No se pudo completar el procesamiento. Inténtalo de nuevo.')));
  }
}

function finishOperation(operation) {
  if (state.activeJob !== operation) return;
  state.activeJob = null;
  if (operation.tool !== 'transcribe' && (operation.terminal || !operation.id)) forgetJob(sessionStorage);
  render();
}

async function resumeJob() {
  if (state.activeJob) return;
  const storedId = recalledJobId(sessionStorage);
  let job;
  try {
    const [active, stored] = await Promise.all([
      fetchActiveJob(),
      storedId ? fetchJob(storedId).catch(error => {
        if (error?.status === 404) return null;
        throw error;
      }) : null
    ]);
    job = resumableJob(active, stored);
  } catch {
    return;
  }
  if (state.activeJob || pickingFile) return;
  if (!job) {
    forgetJob(sessionStorage);
    return;
  }
  const operation = {
    tool: job.tool,
    files: [],
    options: null,
    localToken: null,
    controller: new AbortController(),
    id: job.id,
    resumed: true
  };
  state.activeJob = operation;
  rememberJob(sessionStorage, job.id);
  clearResult(job.tool);
  state[job.tool].error = '';
  jobProgress.begin(TOOL_INFO[job.tool].progressLabel, 'Retomando el trabajo.');
  jobProgress.update(job.progress ?? 0, job.progress_detail);
  replacingRoute(() => setActiveTool(job.tool));
  try {
    await followJob(operation);
  } catch (error) {
    failOperation(operation, error);
  } finally {
    finishOperation(operation);
  }
}

async function cancelActiveJob() {
  const operation = state.activeJob;
  if (!operation?.id || operation.cancelling) return;
  operation.cancelling = true;
  renderSummary();
  try {
    await cancelJob(operation.id);
  } catch (error) {
    operation.cancelling = false;
    if (state.activeJob === operation && error?.status !== 409) {
      setError(operation.tool, error instanceof APIError ? error.message : 'No se pudo cancelar el trabajo.');
    } else {
      renderSummary();
    }
  }
}

navButtons.forEach(button => button.addEventListener('click', () => {
  setActiveTool(button.dataset.tool === 'convert'
    ? KIND_TOOLS[readConvertKind(localStore)]
    : button.dataset.tool === 'speed' ? SPEED_KIND_TOOLS[readSpeedKind(localStore)]
    : button.dataset.tool === 'trim' ? TRIM_KIND_TOOLS[readTrimKind(localStore)] : button.dataset.tool);
}));

document.querySelectorAll('[data-convert-kind]').forEach(group => {
  const ownKind = kindOfTool(group.closest('[data-tool-form]').dataset.toolForm);
  group.addEventListener('change', event => {
    const kind = event.target.value;
    group.querySelector(`input[value="${ownKind}"]`).checked = true;
    if (kind === ownKind) return;
    audioBatch.stop();
    writeConvertKind(localStore, kind);
    setActiveTool(KIND_TOOLS[kind]);
    forms.get(KIND_TOOLS[kind]).querySelector(`[data-convert-kind] input[value="${kind}"]`).focus();
  });
});
document.querySelectorAll('[data-speed-kind]').forEach(group => {
  const ownKind = speedKindOfTool(group.closest('[data-tool-form]').dataset.toolForm);
  group.addEventListener('change', event => {
    const kind = event.target.value;
    group.querySelector(`input[value="${ownKind}"]`).checked = true;
    if (kind === ownKind) return;
    writeSpeedKind(localStore, kind);
    setActiveTool(SPEED_KIND_TOOLS[kind]);
    forms.get(SPEED_KIND_TOOLS[kind]).querySelector(`[data-speed-kind] input[value="${kind}"]`).focus();
  });
});
document.querySelectorAll('[data-trim-kind]').forEach(group => {
  const ownKind = trimKindOfTool(group.closest('[data-tool-form]').dataset.toolForm);
  group.addEventListener('change', event => {
    const kind = event.target.value;
    group.querySelector(`input[value="${ownKind}"]`).checked = true;
    if (kind === ownKind) return;
    previewControllers.get(TRIM_KIND_TOOLS[ownKind]).element.pause();
    writeTrimKind(localStore, kind);
    setActiveTool(TRIM_KIND_TOOLS[kind]);
    forms.get(TRIM_KIND_TOOLS[kind]).querySelector(`[data-trim-kind] input[value="${kind}"]`).focus();
  });
});
libraryNav.addEventListener('click', () => showLibrary());
subtitlesNav.addEventListener('click', showSubtitles);
vocabularyNav.addEventListener('click', showVocabulary);
jobCancelButton.addEventListener('click', cancelActiveJob);

document.querySelectorAll('[data-choose]').forEach(button => {
  button.addEventListener('click', () => {
    if (NATIVE_PICKER_TOOLS.has(button.dataset.choose) && !remoteClient) chooseLocalFile(button.dataset.choose);
    else forms.get(button.dataset.choose)?.querySelector('.file-input')?.click();
  });
});

document.querySelectorAll('.file-input').forEach(input => {
  input.addEventListener('change', () => {
    const tool = input.closest('[data-tool-form]')?.dataset.toolForm;
    if (!tool) return;
    const files = [...input.files];
    input.value = '';
    if (remoteClient && NATIVE_PICKER_TOOLS.has(tool)) handleDrop(tool, files);
    else addFiles(tool, files);
  });
});

const blockedTimers = new Map();

function applyDropSettings(settings) {
  document.querySelectorAll('[data-drop-title]').forEach(title => {
    title.dataset.onText ??= title.textContent;
    title.textContent = settings.dropEnabled ? title.dataset.onText : title.dataset.offText;
  });
  document.querySelectorAll('[data-drop-off-note]').forEach(note => {
    note.textContent = DROP_OFF_NOTE;
    note.hidden = settings.dropEnabled;
  });
}

const settingsElement = document.querySelector('#settings');
if (remoteClient) settingsElement.dataset.remote = 'true';

const dropSettings = createSettingsDialog({
  dialog: settingsElement,
  openButton: document.querySelector('#open-settings'),
  storage: localStore,
  onChange: applyDropSettings,
  theme: globalThis.irkTheme
});
const heavyFileDialog = createHeavyFileDialog(document.querySelector('#heavy-file'));
applyDropSettings(dropSettings.current());

if (remoteClient) {
  Object.entries(REMOTE_HINTS).forEach(([tool, text]) => {
    const hint = document.getElementById(hintId(tool));
    if (hint) hint.textContent = text;
  });
}

function flashBlocked(tool) {
  const zone = document.querySelector(`[data-drop-zone="${tool}"]`);
  zone.classList.add('is-blocked');
  clearTimeout(blockedTimers.get(tool));
  blockedTimers.set(tool, setTimeout(() => zone.classList.remove('is-blocked'), 3000));
  setError(tool, DROP_BLOCKED_MESSAGE, [], 'info');
}

async function dropChoice(tool, files) {
  const decision = dropDecision(tool, files, dropSettings.current());
  if (decision !== 'warn') return decision;
  const largest = files.reduce((max, item) => item.size > max.size ? item : max, files[0]);
  const { choice, dontAsk } = await heavyFileDialog.ask({ kind: fileKind(tool, largest.name), sizeLabel: formatBytes(largest.size), remote: remoteClient });
  if (dontAsk) dropSettings.disableHeavyWarning();
  return choice === 'continue' ? 'accept' : choice;
}

async function handleDrop(tool, fileList) {
  const files = [...fileList];
  const choice = await dropChoice(tool, files);
  if (choice === 'blocked') flashBlocked(tool);
  else if (choice === 'pick') chooseLocalFile(tool);
  else if (choice === 'accept') addFiles(tool, files);
}

document.querySelectorAll('[data-drop-zone]').forEach(zone => {
  bindDropZone(zone, zone.dataset.dropZone, handleDrop, () => !state.activeJob && !pickingFile);
});

document.addEventListener('click', event => {
  const retryUpload = event.target.closest('[data-retry-upload]');
  if (retryUpload) {
    const tool = retryUpload.dataset.retryUpload;
    const entry = state[tool].files[0];
    if (entry?.upload?.state === 'failed') {
      startUpload(tool, entry, entry.uploadToken ? { token: entry.uploadToken, chunkSize: entry.upload.chunkSize } : null);
    }
    return;
  }
  const remove = event.target.closest('[data-remove-file]');
  if (remove) {
    const { removeFile: tool, entryIndex } = remove.dataset;
    const [entry] = state[tool].files.splice(Number(entryIndex), 1);
    releaseEntry(entry);
    clearResult(tool);
    setError(tool, '');
    if ((isMediaTool(tool) || tool === 'transcribe' || tool === 'speed_audio' || playerPreviews.has(tool)) && state[tool].files.length === 0) clearFiles(tool);
    else {
      renderFileList(tool);
      render();
    }
  }
  const clear = event.target.closest('[data-clear]');
  if (clear) clearFiles(clear.dataset.clear);
});

function rememberField(form, tool, name) {
  const field = captureField(form, tool, name);
  if ('speed' in field && !isSpeedText(field.speed)) return;
  saveOptions(localStore, tool, { ...readSavedOptions(localStore, tool), ...field });
}

forms.forEach((form, tool) => {
  form.addEventListener('submit', event => {
    event.preventDefault();
    processTool(tool);
  });
  const onOptionEvent = event => {
    if (!changesToolOptions(event.target)) return;
    syncOptionChange(tool);
    rememberField(form, tool, event.target.name);
  };
  form.addEventListener('input', onOptionEvent);
  form.addEventListener('change', onOptionEvent);
});

function bindMediaController(tool) {
  const controller = mediaControllers.get(tool);
  const media = controller.element;
  const form = forms.get(tool);
  controller.editor = createTrimEditor({
    form,
    media,
    onSelectionChange: () => syncOptionChange(tool),
    onPlayError: message => setError(tool, message)
  });

  media.addEventListener('loadedmetadata', () => {
    const duration = Number(media.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      controller.previewFailed = true;
      controller.editor.reset();
      controller.warning.classList.remove('is-hidden');
      render();
      return;
    }
    controller.previewFailed = false;
    controller.editor.load(duration);
    rememberVideoSize(tool, media);
    const entry = state[tool].files[0];
    if (entry) controller.editor.loadVisuals(entry);
    controller.playButton.disabled = false;
    controller.warning.classList.add('is-hidden');
    readRawOptions(tool);
    render();
  });

  media.addEventListener('error', () => {
    if (!state[tool].files.length) return;
    controller.previewFailed = true;
    controller.editor.reset();
    controller.warning.classList.remove('is-hidden');
    controller.playButton.disabled = true;
    render();
  });
}

mediaControllers.forEach((_controller, tool) => bindMediaController(tool));

function bindPlayerPreview(tool) {
  const preview = playerPreviews.get(tool);
  preview.player = createMediaPlayer({
    root: preview.previewWrap,
    media: preview.element,
    onPlayError: message => setError(tool, message)
  });
  preview.element.addEventListener('loadedmetadata', () => {
    const duration = Number(preview.element.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      failPlayerPreview(tool);
      return;
    }
    preview.previewFailed = false;
    preview.player.load(duration);
    preview.warning.classList.add('is-hidden');
    rememberVideoSize(tool, preview.element);
    render();
  });
  preview.element.addEventListener('error', () => {
    if (!state[tool].files.length) return;
    failPlayerPreview(tool);
  });
}

playerPreviews.forEach((_preview, tool) => bindPlayerPreview(tool));

forms.forEach((form, tool) => restoreOptions(form, tool, readSavedOptions(localStore, tool)));

window.addEventListener('pagehide', event => {
  if (state.activeJob) {
    const operation = state.activeJob;
    operation.controller.abort();
    if (operation.tool === 'transcribe') {
      if (operation.id) navigator.sendBeacon(`/api/jobs/${encodeURIComponent(operation.id)}/cancel`);
      transcribeTool.fail({ code: 'cancelled' });
      state.transcribe.error = '';
    }
    state.activeJob = null;
  }
  if (!event.persisted) {
    Object.values(state).forEach(toolState => {
      toolState?.files?.forEach(releaseEntry);
    });
    previewControllers.forEach(({ element }) => {
      element.pause();
      element.removeAttribute('src');
      element.load();
    });
    speedAudioPlayer.pause();
  }
  render();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    render();
    resumeJob();
  }
});

updateImageOptionVisibility(forms.get('images'));
renderFileList('images');
renderFileList('audio');
renderFileList('trim');
renderFileList('compress');
renderFileList('speed');
renderFileList('speed_audio');
renderFileList('trim_audio');
renderFileList('transcribe');
renderFileList('convert_audio');
renderFileList('convert_video');
window.addEventListener('popstate', () => applyRoute(location.pathname));
applyRoute(location.pathname);
document.documentElement.removeAttribute('data-loading');
resumeJob();
subtitlesView.resume().then(resumed => {
  if (resumed) replacingRoute(showSubtitles);
});
