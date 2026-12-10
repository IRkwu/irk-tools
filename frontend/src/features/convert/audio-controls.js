import { createOptionPicker } from '../../shared/option-picker.js';
import {
  CONVERT_AUDIO_FORMATS, DEFAULT_AUDIO_QUALITY, audioBatchDetail, audioBatchOutputName, estimateAudioBatchBytes, reductionPercent
} from './audio-convert.js';

function qualityOption(quality, checked, disabled) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'quality';
  input.value = quality.id;
  input.checked = checked;
  input.disabled = disabled;
  const hint = document.createElement('small');
  hint.textContent = quality.hint;
  label.append(input, ` ${quality.label}`, hint);
  return label;
}

export function createConvertAudioControls({ form, clock, formatBytes }) {
  const remembered = { ...DEFAULT_AUDIO_QUALITY };
  const group = form.querySelector('#convert-audio-quality-group');
  const qualityBlock = form.querySelector('#convert-audio-quality-block');
  const losslessNote = form.querySelector('#convert-audio-lossless-note');
  const pickerRoot = form.querySelector('#convert-audio-format-picker');
  const pct = form.querySelector('[data-stat-pct]');
  let rendered = null;
  let last = [];
  let locked = false;

  const picker = createOptionPicker({
    root: pickerRoot,
    options: CONVERT_AUDIO_FORMATS,
    inputName: 'format',
    idPrefix: 'convert-audio-format',
    meters: [{ key: 'light', label: 'Liviano' }, { key: 'fidelity', label: 'Fidelidad' }],
    label: 'Formato de salida'
  });

  pickerRoot.addEventListener('change', event => {
    if (event.target.name === 'format') render(last);
  });

  group.addEventListener('change', event => {
    if (event.target.name !== 'quality') return;
    remembered[form.elements.format.value] = event.target.value;
    render(last);
  });

  function render(entries) {
    last = entries;
    const format = form.elements.format.value;
    const spec = CONVERT_AUDIO_FORMATS.find(item => item.id === format);
    if (rendered !== format) {
      group.replaceChildren(...spec.qualities.map(quality => qualityOption(quality, quality.id === remembered[format], locked)));
      rendered = format;
    }
    qualityBlock.hidden = spec.qualities.length === 0;
    losslessNote.hidden = !spec.note;
    losslessNote.textContent = spec.note ?? '';
    const quality = spec.qualities.length ? form.elements.quality?.value ?? null : null;
    const channels = form.elements.channels.value;
    const count = entries.length;
    const totalBytes = entries.reduce((sum, entry) => sum + entry.file.size, 0);
    const durationKnown = count > 0 && entries.every(entry => entry.duration > 0);
    const totalDuration = durationKnown ? entries.reduce((sum, entry) => sum + entry.duration, 0) : null;
    const bytes = estimateAudioBatchBytes(entries.map(entry => ({ duration: entry.duration })), format, quality, channels);
    const reduction = reductionPercent(bytes, totalBytes);
    form.querySelector('#convert-audio-count').textContent = count === 1 ? '1 audio' : `${count} audios`;
    form.querySelector('#convert-audio-weight').textContent = count
      ? [totalDuration ? clock(totalDuration) : '', `${formatBytes(totalBytes)} en total`].filter(Boolean).join(' · ')
      : '';
    form.querySelector('[data-output-badge]').textContent = spec.name;
    form.querySelector('[data-output-name]').textContent = audioBatchOutputName(entries.map(entry => entry.file.name), format);
    form.querySelector('[data-output-detail]').textContent = audioBatchDetail(count, format, quality, channels, form.elements.strip_metadata.checked);
    form.querySelector('[data-stat-duration]').textContent = totalDuration ? clock(totalDuration) : '—';
    form.querySelector('[data-stat-size]').textContent = bytes ? `≈ ${formatBytes(bytes)}` : '—';
    pct.textContent = reduction;
    pct.hidden = !reduction;
    form.querySelector('[data-stat-batch]').textContent = count ? (count === 1 ? '1 archivo' : `${count} archivos`) : '—';
  }

  return {
    render,
    setDisabled(disabled) {
      locked = disabled;
      group.querySelectorAll('input').forEach(input => { input.disabled = disabled; });
      picker.setDisabled(disabled);
    }
  };
}
