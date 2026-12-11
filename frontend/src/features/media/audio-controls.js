import { createOptionPicker } from '../../shared/option-picker.js';
import {
  AUDIO_FORMATS, audioOutputDetail, audioOutputName, audioQualities, defaultAudioQuality, estimateAudioBytes, willCopyAudio
} from './audio-formats.js';
import { formatChannels } from './media-info.js';

const EMPTY_DETAIL = 'Audio MP3, M4A, OPUS, FLAC o WAV · El resultado listo se mostrará en el panel lateral.';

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

export function createAudioControls({ form, clock, formatBytes }) {
  const remembered = { mp3: 'vbr', m4a: '192', opus: '96' };
  const group = form.querySelector('#audio-quality-group');
  const qualityBlock = form.querySelector('#audio-quality-block');
  const copyNote = form.querySelector('#audio-copy-note');
  const wavNote = form.querySelector('#audio-wav-note');
  let rendered = null;
  let lastEntry = null;
  let lastDetails = null;
  let locked = false;

  const pickerRoot = form.querySelector('#audio-format-picker');
  const picker = createOptionPicker({
    root: pickerRoot,
    options: AUDIO_FORMATS,
    inputName: 'format',
    idPrefix: 'audio-format',
    meters: [{ key: 'light', label: 'Liviano' }, { key: 'fidelity', label: 'Fidelidad' }],
    label: 'Formato de salida'
  });

  pickerRoot.addEventListener('change', event => {
    if (event.target.name === 'format') render(lastEntry, lastDetails);
  });

  group.addEventListener('change', event => {
    if (event.target.name !== 'quality') return;
    remembered[form.elements.format.value] = event.target.value;
    render(lastEntry, lastDetails);
  });

  function renderQualities(format, copying) {
    if (rendered !== format) {
      const selected = remembered[format] ?? defaultAudioQuality(format);
      group.replaceChildren(...audioQualities(format).map(quality => qualityOption(quality, quality.id === selected, locked || copying)));
      rendered = format;
    }
    group.querySelectorAll('input').forEach(input => {
      input.disabled = locked || copying;
    });
  }

  function render(entry, details) {
    lastEntry = entry;
    lastDetails = details;
    const format = form.elements.format.value;
    const copying = willCopyAudio(format, details?.audio_codec);
    renderQualities(format, copying);
    const lossless = !audioQualities(format).length;
    const spec = AUDIO_FORMATS.find(item => item.id === format);
    const quality = lossless ? null : form.elements.quality?.value;
    qualityBlock.hidden = lossless;
    wavNote.textContent = spec.note ?? '';
    wavNote.hidden = !spec.note;
    copyNote.hidden = !copying;
    const channels = formatChannels(details?.channels);
    const bytes = entry ? estimateAudioBytes(details.duration, format, quality, details) : null;
    form.querySelector('[data-output-badge]').textContent = spec.name;
    form.querySelector('[data-output-name]').textContent = entry ? audioOutputName(entry.file.name, format) : 'Archivo de salida';
    form.querySelector('[data-output-detail]').textContent = entry ? audioOutputDetail(format, quality, details) : EMPTY_DETAIL;
    form.querySelector('[data-stat-duration]').textContent = entry && details.duration ? clock(details.duration) : '—';
    form.querySelector('[data-stat-size]').textContent = bytes ? `≈ ${formatBytes(bytes)}` : '—';
    form.querySelector('[data-stat-channels]').textContent = channels || '—';
    form.querySelector('[data-stat-channels-box]').hidden = Boolean(entry) && !channels;
  }

  return {
    render,
    setDisabled(disabled) {
      locked = disabled;
      group.querySelectorAll('input').forEach(input => {
        input.disabled = locked || willCopyAudio(form.elements.format.value, lastDetails?.audio_codec);
      });
      picker.setDisabled(disabled);
    }
  };
}
