import { createOptionPicker } from '../../shared/option-picker.js';
import {
  COMPRESS_QUALITIES, MIB, MODE_NOTES, compressOutputDetail, compressOutputName, compressProblem, defaultTargetMib,
  estimateCompressBytes, fpsChoices, parseTargetMib, presetState, reductionLabel, resolutionChoices, resolveCompressOptions
} from './compress-options.js';

const EMPTY_DETAIL = 'Video MP4 H.264/AAC · El resultado listo se mostrará en el panel lateral.';
const ESTIMATE_NOTES = {
  size: 'El resultado queda cerca del objetivo, normalmente un poco por debajo.',
  quality: 'Estimación aproximada: el tamaño final suele quedar a ±15 %.'
};

function segment(name, choice, checked, disabled) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = name;
  input.value = choice.id;
  input.checked = checked;
  input.disabled = disabled;
  const hint = document.createElement('small');
  hint.textContent = choice.hint;
  label.append(input, ` ${choice.label}`, hint);
  return label;
}

export function createCompressControls({ form, clock, formatBytes }) {
  const picker = createOptionPicker({
    root: form.querySelector('#compress-quality-picker'),
    options: COMPRESS_QUALITIES,
    inputName: 'quality',
    idPrefix: 'compress-quality',
    meters: [{ key: 'light', label: 'Liviano' }, { key: 'fidelity', label: 'Fidelidad' }],
    label: 'Calidad'
  });
  const groups = {
    resolution: { root: form.querySelector('#compress-resolution-group'), key: '' },
    fps: { root: form.querySelector('#compress-fps-group'), key: '' }
  };
  const target = form.elements.target_mib;
  const chips = [...form.querySelectorAll('[data-size-preset]')];
  let locked = false;
  let lastSize = null;
  let lastFile = null;
  let lastMode = null;

  chips.forEach(chip => chip.addEventListener('click', () => {
    target.value = chip.dataset.sizePreset;
    target.dispatchEvent(new Event('input', { bubbles: true }));
  }));

  function renderGroup(name, choices, preferred = null) {
    const group = groups[name];
    const key = choices.map(choice => `${choice.id}:${choice.hint}`).join('|');
    if (group.key === key && !preferred) return;
    const current = preferred ?? form.elements[name]?.value;
    const selected = choices.some(choice => choice.id === current) ? current : 'original';
    group.root.replaceChildren(...choices.map(choice => segment(name, choice, choice.id === selected, locked)));
    group.key = key;
  }

  function readOptions() {
    return {
      mode: form.elements.mode.value,
      quality: form.elements.quality.value,
      target_mib: target.value,
      resolution: form.elements.resolution?.value || 'original',
      fps: form.elements.fps?.value || 'original',
      remove_audio: form.elements.remove_audio.checked
    };
  }

  function renderChips(sizeBytes) {
    chips.forEach(chip => {
      const state = presetState(Number(chip.dataset.sizePreset), sizeBytes, target.value);
      chip.setAttribute('aria-pressed', String(state.pressed));
      chip.disabled = locked || state.disabled;
    });
  }

  function showEstimate(bytes, sizeBytes, note) {
    const cell = form.querySelector('[data-stat-size]');
    form.querySelector('[data-compress-estimate-note]').textContent = ESTIMATE_NOTES[note];
    if (!bytes) {
      cell.textContent = '—';
      return;
    }
    const reduction = document.createElement('span');
    reduction.className = 'est-pct';
    reduction.textContent = reductionLabel(bytes, sizeBytes);
    cell.replaceChildren(`≈ ${formatBytes(bytes)}`, reduction);
  }

  function fitTarget(file, sizeBytes) {
    if (!file || file === lastFile) return;
    lastFile = file;
    const current = parseTargetMib(target.value);
    if (current && current * MIB < sizeBytes) return;
    target.value = String(defaultTargetMib(sizeBytes)).replace('.', ',');
  }

  function render(entry, details) {
    const info = entry ? details : null;
    const sizeBytes = entry?.file.size ?? null;
    lastSize = sizeBytes;
    fitTarget(entry?.file, sizeBytes);
    const mode = form.elements.mode.value;
    const preferred = mode !== lastMode && mode === 'size' ? 'auto' : null;
    lastMode = mode;
    renderGroup('resolution', resolutionChoices(info, readOptions()), preferred);
    renderGroup('fps', fpsChoices(info));
    const options = resolveCompressOptions(info, readOptions());
    form.querySelector('#compress-quality-block').hidden = options.mode !== 'quality';
    form.querySelector('#compress-size-block').hidden = options.mode !== 'size';
    form.querySelector('[data-compress-note]').textContent = MODE_NOTES[options.mode];
    form.querySelector('#compress-audio-detail').textContent = options.remove_audio
      ? 'El video se guardará sin sonido'
      : 'Conserva el audio en AAC 128 kbps';
    target.style.setProperty('--digits', String(Math.max(1, target.value.length)));
    form.querySelector('[data-compress-size-of]').textContent = sizeBytes ? `de ${formatBytes(sizeBytes)}` : '';
    renderChips(sizeBytes);
    form.querySelector('[data-output-name]').textContent = entry ? compressOutputName(entry.file.name) : 'Archivo de salida';
    form.querySelector('[data-output-detail]').textContent = entry ? compressOutputDetail(details, options) : EMPTY_DETAIL;
    form.querySelector('[data-stat-duration]').textContent = entry && details.duration ? clock(details.duration) : '—';
    form.querySelector('[data-stat-original]').textContent = sizeBytes ? formatBytes(sizeBytes) : '—';
    showEstimate(entry ? estimateCompressBytes(details, sizeBytes, options) : null, sizeBytes, options.mode);
  }

  return {
    render,
    problem: (entry, details) => entry ? compressProblem(details, entry.file.size, readOptions()) : null,
    setDisabled(disabled) {
      locked = disabled;
      picker.setDisabled(disabled);
      Object.values(groups).forEach(group => group.root.querySelectorAll('input').forEach(input => {
        input.disabled = disabled;
      }));
      renderChips(lastSize);
    }
  };
}
