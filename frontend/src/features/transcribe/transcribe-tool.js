import { activeSegmentIndex, clock, countWords, describeProcessor, estimateTranscriptionSeconds, formatElapsed, formatEstimate, fullText, splitMatches, TRANSCRIBE_MODELS, transcribeOutputDetail, transcriptOutputName } from './transcription.js';
import { createOptionPicker } from '../../shared/option-picker.js';
import { createTranscribeWave } from './transcribe-wave.js';
import { activeEntry, buildTimeline, followRow } from '../../shared/karaoke.js';
import { bindVolumeControls } from '../../shared/media-controls.js';
import { loadPeaks } from '../../shared/waveform.js';

const PLAY_ICON = 'm8 5 11 7-11 7Z';
const PAUSE_ICON = 'M7 5h4v14H7zM13 5h4v14h-4z';
const GPU_ERRORS = new Set(['gpu_memory', 'gpu_unavailable']);
const MANUAL_SCROLL_HOLD_MS = 4000;
const WORD_RENDER_MARGIN = '400px 0px';

export function createTranscribeTool({ form, requestRender, fetchSegments, fetchHardware, cancelJob, showError, jobProgress, onDuration }) {
  const byId = id => document.getElementById(id);
  const audio = byId('transcribe-audio');
  const playButton = byId('transcribe-play');
  const playIcon = byId('transcribe-play-icon');
  const clockLabel = byId('transcribe-clock');
  const range = byId('transcribe-range');
  const section = byId('transcribe-section');
  const count = byId('transcribe-count');
  const search = byId('transcribe-search');
  const searchCount = byId('transcribe-search-count');
  const showTimes = byId('transcribe-show-times');
  const list = byId('transcribe-text');
  const pending = byId('transcribe-pending');
  const cancelButton = byId('transcribe-cancel');
  const cpuButton = byId('transcribe-use-cpu');
  const primaryButton = form.querySelector('.primary-button');
  const deviceName = byId('transcribe-device-name');
  const deviceStatus = byId('transcribe-device-status');
  const deviceDot = byId('transcribe-device-dot');
  const player = form.querySelector('[data-media-player]');
  const gpuRadio = form.querySelector('input[name="device"][value="gpu"]');
  const outputName = form.querySelector('[data-output-name]');
  const outputDetail = form.querySelector('[data-output-detail]');
  const statDuration = form.querySelector('[data-stat-duration]');
  const statEstimate = form.querySelector('[data-stat-estimate]');
  const statDevice = form.querySelector('[data-stat-device]');
  const details = byId('transcribe-details');
  const languageLabel = byId('transcribe-language');
  const modelLabel = byId('transcribe-model');
  const elapsedLabel = byId('transcribe-elapsed');
  const actions = byId('transcribe-actions');
  const txtLink = byId('transcribe-download-txt');
  const srtLink = byId('transcribe-download-srt');
  const copyButton = byId('transcribe-copy');
  const formatRow = document.querySelector('#result-format').closest('.result-row');
  const statusRow = document.querySelector('#result-detail').closest('.result-row');
  const genericDownload = document.querySelector('#download-link');
  const formatValue = document.querySelector('#result-format');

  const run = {
    phase: 'idle',
    jobId: null,
    errorCode: null,
    segments: [],
    progress: 0,
    startedAt: 0,
    device: 'gpu',
    fetching: false,
    activeIndex: -1,
    hasOutput: false,
    textComplete: false,
    timeline: [],
    spans: new Map(),
    currentWord: null,
    followPausedUntil: 0
  };
  let frame = 0;
  let copyTimer;
  let hardware;
  let sourceName = '';
  let peaksRequest = null;

  const wave = createTranscribeWave({
    box: byId('transcribe-wave'),
    ruler: byId('transcribe-ruler'),
    media: audio,
    onSeek: time => {
      audio.currentTime = time;
      syncPlayer();
    }
  });
  const picker = createOptionPicker({
    root: byId('transcribe-model-picker'),
    options: TRANSCRIBE_MODELS,
    inputName: 'model',
    idPrefix: 'transcribe-model',
    meters: [{ key: 'speed', label: 'Velocidad' }, { key: 'accuracy', label: 'Precisión' }],
    label: 'Modelo'
  });
  bindVolumeControls(player, audio);

  const wordObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      wordSpans(Number(entry.target.dataset.index));
      wordObserver.unobserve(entry.target);
    }
  }, { root: list, rootMargin: WORD_RENDER_MARGIN });

  function searching() {
    return Boolean(search.value.trim());
  }

  function wordSpans(index) {
    const known = run.spans.get(index);
    if (known) return known;
    const segment = run.segments[index];
    const row = list.querySelector(`[data-index="${index}"]`);
    if (!segment || !row || searching()) return [];
    const spans = (segment.words ?? []).map(([text, start, end]) => {
      const span = document.createElement('span');
      span.className = 'word';
      span.dataset.seek = String(start);
      span.dataset.end = String(end);
      span.textContent = text;
      return span;
    });
    if (spans.length) {
      const paragraph = row.querySelector('p');
      paragraph.replaceChildren();
      spans.forEach((span, position) => {
        if (position) paragraph.append(' ');
        paragraph.append(span);
      });
    }
    run.spans.set(index, spans);
    return spans;
  }

  function stopLoop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function audioDuration() {
    const duration = Number(audio.duration);
    if (Number.isFinite(duration) && duration > 0) return duration;
    return run.segments.at(-1)?.end ?? 0;
  }

  function buildRow(segment, index) {
    const row = document.createElement('div');
    row.className = 'segment';
    row.dataset.index = String(index);
    const time = document.createElement('button');
    time.type = 'button';
    time.className = 'segment-time';
    time.dataset.seek = String(segment.start);
    time.textContent = clock(segment.start);
    time.setAttribute('aria-label', `Ir a ${clock(segment.start)}`);
    const text = document.createElement('p');
    for (const part of splitMatches(segment.text, search.value)) {
      if (part.match) {
        const mark = document.createElement('mark');
        mark.textContent = part.text;
        text.append(mark);
      } else {
        text.append(document.createTextNode(part.text));
      }
    }
    row.append(time, text);
    return row;
  }

  function renderSearchCount() {
    const query = search.value.trim();
    if (!query) {
      searchCount.textContent = '';
      return;
    }
    const matches = run.segments.reduce(
      (total, segment) => total + splitMatches(segment.text, query).filter(part => part.match).length,
      0
    );
    searchCount.textContent = `${matches} ${matches === 1 ? 'coincidencia' : 'coincidencias'}`;
  }

  function syncActiveRow() {
    const time = audio.currentTime || 0;
    const next = activeSegmentIndex(run.segments, time);
    const entry = searching() ? null : activeEntry(run.timeline, time);
    const word = entry && entry.word >= 0 ? wordSpans(entry.segment)[entry.word] ?? null : null;
    if (word !== run.currentWord) {
      run.currentWord?.classList.remove('is-current');
      word?.classList.add('is-current');
      run.currentWord = word;
    }
    if (next === run.activeIndex && list.querySelector('.is-active')) return;
    list.querySelector('.is-active')?.classList.remove('is-active');
    run.activeIndex = next;
    const row = next >= 0 ? list.querySelector(`[data-index="${next}"]`) : null;
    row?.classList.add('is-active');
    if (row && !audio.paused && performance.now() >= run.followPausedUntil) followRow(list, row);
  }

  function renderList() {
    wordObserver.disconnect();
    run.spans = new Map();
    run.currentWord = null;
    run.timeline = buildTimeline(run.segments);
    list.replaceChildren(...run.segments.map(buildRow));
    list.querySelectorAll('.segment').forEach(row => wordObserver.observe(row));
    run.activeIndex = -1;
    syncActiveRow();
    renderSearchCount();
  }

  function appendRows(segments, firstIndex) {
    const followsEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.append(...segments.map((segment, offset) => buildRow(segment, firstIndex + offset)));
    run.timeline = buildTimeline(run.segments);
    list.querySelectorAll('.segment').forEach(row => {
      if (Number(row.dataset.index) >= firstIndex) wordObserver.observe(row);
    });
    if (followsEnd) list.scrollTop = list.scrollHeight;
    syncActiveRow();
    renderSearchCount();
  }

  function syncPlayer() {
    const duration = audioDuration();
    const time = audio.currentTime || 0;
    clockLabel.textContent = `${clock(time)} / ${clock(duration)}`;
    range.max = String(duration || 0);
    range.value = String(time);
    range.disabled = !(Number(audio.duration) > 0);
    range.hidden = wave.hasPeaks();
    playButton.disabled = range.disabled;
    playIcon.setAttribute('d', audio.paused ? PLAY_ICON : PAUSE_ICON);
    playButton.setAttribute('aria-label', audio.paused ? 'Reproducir' : 'Pausar');
    wave.paint();
    syncActiveRow();
  }

  async function loadWave(entry) {
    peaksRequest?.abort();
    wave.setPeaks(null);
    if (!entry) return;
    const controller = new AbortController();
    peaksRequest = controller;
    try {
      const peaks = await loadPeaks('transcribe', entry, controller.signal);
      if (peaksRequest === controller) wave.setPeaks(peaks);
    } catch {
      if (peaksRequest === controller) wave.setPeaks(null);
    } finally {
      if (peaksRequest === controller) peaksRequest = null;
      syncPlayer();
    }
  }

  function renderDevice() {
    const device = form.elements.device.value;
    const info = describeProcessor(hardware, device);
    deviceName.textContent = info.name;
    deviceName.title = info.name;
    deviceStatus.textContent = info.status;
    deviceDot.className = `dot${info.tone === 'ok' ? '' : ` is-${info.tone}`}`;
    if (hardware && !hardware.gpu) gpuRadio.disabled = true;
    statDevice.textContent = sourceName ? info.short : '—';
    statDevice.title = info.full;
  }

  fetchHardware()
    .then(data => {
      hardware = data && typeof data === 'object' ? data : null;
      if (hardware && !hardware.gpu) form.elements.device.value = 'cpu';
    })
    .catch(() => {
      hardware = null;
    })
    .finally(() => requestRender());

  async function pullSegments() {
    if (!run.jobId || run.fetching) return;
    const jobId = run.jobId;
    run.fetching = true;
    try {
      const data = await fetchSegments(jobId, run.segments.length);
      if (run.jobId !== jobId || !data.segments.length) return;
      const firstIndex = run.segments.length;
      run.segments.push(...data.segments);
      const wasHidden = section.hidden;
      renderSection();
      if (wasHidden) renderList();
      else appendRows(data.segments, firstIndex);
    } finally {
      run.fetching = false;
    }
  }

  function renderSection() {
    const processing = run.phase === 'processing';
    section.hidden = !run.segments.length || !(processing || run.phase === 'done');
    pending.hidden = !processing;
    count.textContent = processing
      ? 'Texto parcial'
      : `${run.segments.length} ${run.segments.length === 1 ? 'segmento' : 'segmentos'} · ${countWords(run.segments)} palabras`;
    list.classList.toggle('hide-times', !showTimes.checked);
  }

  function renderProgress() {
    const processed = run.segments.at(-1)?.end;
    const duration = audioDuration();
    jobProgress.update(
      run.progress,
      processed === undefined ? null : `${clock(Math.min(processed, duration))} de ${clock(duration)} procesados`
    );
  }

  function clearRun() {
    run.jobId = null;
    run.errorCode = null;
    run.segments = [];
    run.progress = 0;
    run.activeIndex = -1;
    run.hasOutput = false;
    run.textComplete = false;
    wordObserver.disconnect();
    run.timeline = [];
    run.spans = new Map();
    run.currentWord = null;
    list.replaceChildren();
    search.value = '';
    searchCount.textContent = '';
  }

  playButton.addEventListener('click', async () => {
    if (audio.paused) await audio.play().catch(() => {});
    else audio.pause();
    syncPlayer();
  });
  range.addEventListener('input', () => {
    audio.currentTime = Number(range.value);
    syncPlayer();
  });
  ['timeupdate', 'play', 'pause', 'ended', 'seeked'].forEach(name => audio.addEventListener(name, syncPlayer));
  function tick() {
    syncPlayer();
    frame = audio.paused ? 0 : requestAnimationFrame(tick);
  }
  audio.addEventListener('play', () => {
    if (!frame) frame = requestAnimationFrame(tick);
  });
  ['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach(name => {
    list.addEventListener(name, () => { run.followPausedUntil = performance.now() + MANUAL_SCROLL_HOLD_MS; }, { passive: true });
  });
  audio.addEventListener('loadedmetadata', () => {
    syncPlayer();
    wave.setDuration(Number(audio.duration));
    onDuration(Number(audio.duration));
  });
  list.addEventListener('click', event => {
    const target = event.target.closest('[data-seek]');
    if (!target || window.getSelection().toString()) return;
    run.followPausedUntil = 0;
    audio.currentTime = Number(target.dataset.seek);
    syncPlayer();
  });
  search.addEventListener('input', renderList);
  showTimes.addEventListener('change', renderSection);
  cancelButton.addEventListener('click', async () => {
    if (!run.jobId) return;
    cancelButton.disabled = true;
    try {
      await cancelJob(run.jobId);
    } catch (error) {
      cancelButton.disabled = false;
      if (error?.status !== 409) showError(error?.message || 'No se pudo cancelar la transcripción.');
    }
  });
  cpuButton.addEventListener('click', () => {
    form.elements.device.value = 'cpu';
    form.requestSubmit();
  });
  copyButton.addEventListener('click', async () => {
    clearTimeout(copyTimer);
    try {
      await navigator.clipboard.writeText(fullText(run.segments));
      copyButton.textContent = 'Copiado';
    } catch {
      copyButton.textContent = 'No se pudo copiar';
    }
    copyTimer = setTimeout(() => { copyButton.textContent = 'Copiar texto'; }, 1600);
  });

  return {
    reloadWave(entry) {
      loadWave(entry);
    },
    setAudio(url, entry) {
      sourceName = entry?.file.name ?? '';
      wave.setDuration(0);
      loadWave(entry);
      clearRun();
      stopLoop();
      run.phase = 'idle';
      audio.pause();
      audio.src = url;
      audio.load();
      syncPlayer();
      renderSection();
    },
    reset() {
      clearRun();
      stopLoop();
      run.phase = 'idle';
      sourceName = '';
      peaksRequest?.abort();
      peaksRequest = null;
      wave.setPeaks(null);
      wave.setDuration(0);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      syncPlayer();
      renderSection();
    },
    pause() {
      audio.pause();
      syncPlayer();
    },
    begin() {
      clearRun();
      run.phase = 'processing';
      run.device = form.elements.device.value;
      run.startedAt = Date.now();
      jobProgress.begin('Transcribiendo', 'Cargando el modelo y preparando el audio.');
      languageLabel.textContent = form.elements.language.selectedOptions[0].textContent;
      modelLabel.textContent = picker.current().name;
      picker.close();
      renderSection();
    },
    setJob(id) {
      run.jobId = id;
      requestRender();
    },
    async update(job) {
      run.progress = job.progress ?? 0;
      if (job.segment_count > run.segments.length) await pullSegments().catch(() => {});
      renderProgress();
    },
    async complete(job) {
      while (run.segments.length < job.segment_count) {
        const before = run.segments.length;
        try {
          await pullSegments();
        } catch {
          break;
        }
        if (run.segments.length === before) break;
      }
      run.hasOutput = job.segment_count > 0;
      run.textComplete = run.segments.length >= job.segment_count;
      run.phase = 'done';
      run.progress = 100;
      elapsedLabel.textContent = `${formatElapsed((Date.now() - run.startedAt) / 1000)} · ${run.device === 'gpu' ? 'GPU' : 'CPU'}`;
      txtLink.href = `/api/jobs/${encodeURIComponent(job.id)}/download?format=txt`;
      srtLink.href = `/api/jobs/${encodeURIComponent(job.id)}/download?format=srt`;
      renderSection();
      renderList();
      list.scrollTop = 0;
      syncPlayer();
      return {
        job_id: job.segment_count > 0 ? job.id : null,
        filename: job.filename,
        download_url: job.download_url,
        message: !run.textComplete
          ? 'No se pudo cargar todo el texto. Descárgalo para verlo completo.'
          : run.segments.length
            ? `${countWords(run.segments)} palabras · ${clock(audioDuration())}`
            : job.message
      };
    },
    fail(error) {
      const code = error?.code ?? null;
      clearRun();
      run.phase = code === 'cancelled' ? 'idle' : 'error';
      run.errorCode = code;
      renderSection();
      return code === 'cancelled' ? '' : null;
    },
    render(active) {
      const processing = run.phase === 'processing' && active?.tool === 'transcribe';
      const canUseCpu = run.phase === 'error' && GPU_ERRORS.has(run.errorCode);
      primaryButton.hidden = processing;
      primaryButton.classList.toggle('is-quiet', run.phase === 'done');
      if (run.phase === 'done') primaryButton.textContent = 'Transcribir de nuevo';
      if (canUseCpu) primaryButton.textContent = form.elements.device.value === 'gpu' ? 'Reintentar con GPU' : 'Transcribir con CPU';
      cancelButton.hidden = !processing;
      cancelButton.disabled = !run.jobId;
      cpuButton.hidden = !canUseCpu;
      cpuButton.disabled = Boolean(active);
      picker.setDisabled(Boolean(active));
      renderDevice();
      const model = picker.current();
      const duration = audioDuration();
      const language = form.elements.language.selectedOptions[0].textContent;
      outputName.textContent = sourceName ? transcriptOutputName(sourceName) : 'Transcripción';
      outputDetail.textContent = sourceName
        ? transcribeOutputDetail(language, model.name)
        : 'Texto TXT y subtítulos SRT · El resultado se mostrará abajo.';
      statDuration.textContent = sourceName && duration ? clock(duration) : '—';
      statEstimate.textContent = sourceName
        ? formatEstimate(estimateTranscriptionSeconds(duration, model.id, form.elements.device.value))
        : '—';
    },
    renderRail(tool, toolState) {
      const isTool = tool === 'transcribe';
      const hasResult = isTool && Boolean(toolState.result);
      details.hidden = !hasResult;
      actions.hidden = !(hasResult && run.hasOutput);
      copyButton.hidden = !run.textComplete;
      formatRow.hidden = hasResult;
      statusRow.hidden = hasResult;
      if (isTool) {
        jobProgress.setVisible(run.phase === 'processing');
        genericDownload.classList.add('is-hidden');
        if (!hasResult) formatValue.textContent = 'TXT y SRT';
        if (run.phase === 'processing') renderProgress();
      }
    }
  };
}
