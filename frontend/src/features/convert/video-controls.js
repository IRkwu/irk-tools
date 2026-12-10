import { createOptionPicker } from '../../shared/option-picker.js';
import { reductionPercent } from './audio-convert.js';
import {
  CONVERT_VIDEO_FORMATS, copyNoteText, copyState, effectiveQuality, estimateVideoBytes, resolutionLabel, videoOutputDetail, videoOutputName
} from './video-convert.js';

const EMPTY_DETAIL = 'Video MP4, WebM, MOV o MKV · El resultado listo se mostrará en el panel lateral.';

export function createConvertVideoControls({ form, clock, formatBytes }) {
  const pickerRoot = form.querySelector('#convert-video-format-picker');
  const qualityGroup = form.querySelector('#convert-video-quality-group');
  const copyInput = qualityGroup.querySelector('input[value="copy"]');
  const copyHint = form.querySelector('[data-copy-hint]');
  const copyNote = form.querySelector('#convert-video-copy-note');
  const webmNote = form.querySelector('#convert-video-webm-note');
  const pct = form.querySelector('[data-stat-pct]');
  let chosen = 'copy';
  let lastEntry = null;
  let lastDetails = null;
  let locked = false;

  const picker = createOptionPicker({
    root: pickerRoot,
    options: CONVERT_VIDEO_FORMATS,
    inputName: 'format',
    idPrefix: 'convert-video-format',
    meters: [{ key: 'light', label: 'Liviano' }, { key: 'fidelity', label: 'Fidelidad' }],
    label: 'Formato de salida'
  });

  pickerRoot.addEventListener('change', event => {
    if (event.target.name === 'format') render(lastEntry, lastDetails);
  });

  qualityGroup.addEventListener('change', event => {
    if (event.target.name !== 'quality') return;
    chosen = event.target.value;
    render(lastEntry, lastDetails);
  });

  function render(entry, details) {
    lastEntry = entry;
    lastDetails = details;
    const format = form.elements.format.value;
    const spec = CONVERT_VIDEO_FORMATS.find(item => item.id === format);
    const state = entry ? copyState(format, details) : 'unknown';
    const quality = effectiveQuality(chosen, state);
    qualityGroup.querySelector(`input[value="${quality}"]`).checked = true;
    copyInput.disabled = locked || state === 'no';
    copyHint.textContent = state === 'no' ? 'No disponible' : 'Rápido';
    const showCopy = Boolean(entry) && quality === 'copy' && state === 'yes';
    copyNote.hidden = !showCopy;
    if (showCopy) {
      const text = copyNoteText(details);
      form.querySelector('[data-copy-strong]').textContent = text.strong;
      form.querySelector('[data-copy-rest]').textContent = text.rest;
    }
    webmNote.hidden = !(format === 'webm' && quality !== 'copy');
    const bytes = entry
      ? estimateVideoBytes({ size: entry.file.size, duration: details.duration, width: details.width, height: details.height, fps: details.fps }, format, quality)
      : null;
    const reduction = entry ? reductionPercent(bytes, entry.file.size) : '';
    form.querySelector('[data-output-badge]').textContent = spec.name;
    form.querySelector('[data-output-name]').textContent = videoOutputName(entry?.file.name ?? null, format);
    form.querySelector('[data-output-detail]').textContent = entry ? videoOutputDetail(format, quality, state, details, form.elements.strip_metadata.checked) : EMPTY_DETAIL;
    form.querySelector('[data-stat-duration]').textContent = entry && details.duration > 0 ? clock(details.duration) : '—';
    form.querySelector('[data-stat-size]').textContent = bytes ? `≈ ${formatBytes(bytes)}` : '—';
    pct.textContent = reduction;
    pct.hidden = !reduction;
    form.querySelector('[data-stat-resolution]').textContent = entry ? resolutionLabel(details.width, details.height) : '—';
  }

  return {
    render,
    setDisabled(disabled) {
      locked = disabled;
      picker.setDisabled(disabled);
    }
  };
}
