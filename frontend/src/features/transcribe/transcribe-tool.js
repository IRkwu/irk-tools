import { activeSegmentIndex, clock, countWords, formatElapsed, fullText, splitMatches } from './transcription.js';

const MODEL_NOTES = {
  small: 'Equilibrado. Es la opción por defecto.',
  base: 'Más rápido y menos preciso.',
  turbo: 'Más preciso. Usa más memoria de GPU.'
};
const PLAY_ICON = 'm8 5 11 7-11 7Z';
const PAUSE_ICON = 'M8 5v14M16 5v14';
const GPU_ERRORS = new Set(['gpu_memory', 'gpu_unavailable']);

export function createTranscribeTool({ form, requestRender, fetchSegments, cancelJob, showError, jobProgress }) {
  const byId = id => document.getElementById(id);
  const audio = byId('transcribe-audio');
  const playButton = byId('transcribe-play');
  const playIcon = byId('transcribe-play-icon');
  const timeLabel = byId('transcribe-time');
  const range = byId('transcribe-range');
  const durationLabel = byId('transcribe-duration');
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
  const modelNote = byId('transcribe-model-note');
  const deviceLabel = byId('transcribe-device');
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
    nextDevice: 'gpu',
    fetching: false,
    activeIndex: -1,
    hasOutput: false,
    textComplete: false
  };
  let copyTimer;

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
    const next = activeSegmentIndex(run.segments, audio.currentTime || 0);
    if (next === run.activeIndex && list.querySelector('.is-active')) return;
    list.querySelector('.is-active')?.classList.remove('is-active');
    run.activeIndex = next;
    if (next >= 0) list.querySelector(`[data-index="${next}"]`)?.classList.add('is-active');
  }

  function renderList() {
    list.replaceChildren(...run.segments.map(buildRow));
    run.activeIndex = -1;
    syncActiveRow();
    renderSearchCount();
  }

  function appendRows(segments, firstIndex) {
    const followsEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.append(...segments.map((segment, offset) => buildRow(segment, firstIndex + offset)));
    if (followsEnd) list.scrollTop = list.scrollHeight;
    syncActiveRow();
    renderSearchCount();
  }

  function syncPlayer() {
    const duration = audioDuration();
    timeLabel.textContent = clock(audio.currentTime || 0);
    durationLabel.textContent = clock(duration);
    range.max = String(duration || 0);
    range.value = String(audio.currentTime || 0);
    range.disabled = !(Number(audio.duration) > 0);
    playButton.disabled = range.disabled;
    playIcon.setAttribute('d', audio.paused ? PLAY_ICON : PAUSE_ICON);
    playButton.setAttribute('aria-label', audio.paused ? 'Reproducir' : 'Pausar');
    syncActiveRow();
  }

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
  ['loadedmetadata', 'timeupdate', 'play', 'pause', 'ended'].forEach(name => audio.addEventListener(name, syncPlayer));
  list.addEventListener('click', event => {
    const target = event.target.closest('[data-seek]');
    if (!target) return;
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
    run.nextDevice = 'cpu';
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
    setAudio(url) {
      clearRun();
      run.phase = 'idle';
      audio.pause();
      audio.src = url;
      audio.load();
      syncPlayer();
      renderSection();
    },
    reset() {
      clearRun();
      run.phase = 'idle';
      run.nextDevice = 'gpu';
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
    takeDevice() {
      run.device = run.nextDevice;
      run.nextDevice = 'gpu';
      return run.device;
    },
    begin() {
      clearRun();
      run.phase = 'processing';
      run.startedAt = Date.now();
      jobProgress.begin('Transcribiendo', 'Cargando el modelo y preparando el audio.');
      languageLabel.textContent = form.elements.language.selectedOptions[0].textContent;
      modelLabel.textContent = form.elements.model.selectedOptions[0].textContent;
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
      if (canUseCpu) primaryButton.textContent = 'Reintentar con GPU';
      cancelButton.hidden = !processing;
      cancelButton.disabled = !run.jobId;
      cpuButton.hidden = !canUseCpu;
      cpuButton.disabled = Boolean(active);
      modelNote.textContent = MODEL_NOTES[form.elements.model.value];
      deviceLabel.textContent = processing || run.phase === 'done'
        ? (run.device === 'gpu' ? 'GPU' : 'CPU')
        : 'GPU';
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
