import { createOptionPicker } from '../../shared/option-picker.js';
import {
  COMPRESS_QUALITIES, MIB, MODE_NOTES, compressOutputDetail, compressOutputName, compressProblem, defaultTarget,
  estimateCompressBytes, formatTarget, fpsChoices, parseTargetMib, reductionLabel, resolutionChoices, resolveCompressOptions,
  sanitizeTarget, addsSecondSeparator, sizePresets, sliderToTarget, targetRange, targetToSlider, targetUnit
} from './compress-options.js';
import { videoCodecs, videoFormatName } from './video-output.js';

const EMPTY_DETAIL = 'Mismo formato que el original · El resultado listo se mostrará en el panel lateral.';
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
  target.addEventListener('beforeinput', event => {
    if (event.inputType === 'insertText' && addsSecondSeparator(target.value, target.selectionStart ?? 0, target.selectionEnd ?? 0, event.data)) event.preventDefault();
  });
  target.addEventListener('input', () => {
    const clean = sanitizeTarget(target.value);
    if (clean === target.value) return;
    const caret = sanitizeTarget(target.value.slice(0, target.selectionStart ?? target.value.length)).length;
    target.value = clean;
    target.setSelectionRange?.(caret, caret);
  });
  const chipsRoot = form.querySelector('#compress-size-chips');
  const sliderRow = form.querySelector('[data-size-slider-row]');
  const slider = form.querySelector('[data-size-slider]');
  let chips = [];
  let chipsKey = null;
  let range = null;
  let locked = false;
  let lastFile = null;
  let targetSettled = false;
  let provisionalTarget = null;
  let lastMode = null;

  function setTarget(value) {
    target.value = formatTarget(value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function chipButton(value) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.sizePreset = String(value);
    button.textContent = formatTarget(value);
    button.addEventListener('click', () => setTarget(value));
    return button;
  }

  slider.addEventListener('input', () => {
    if (range?.usable) setTarget(sliderToTarget(Number(slider.value), range));
  });

  function renderGroup(name, choices, preferred = null) {
    const group = groups[name];
    const key = choices.map(choice => `${choice.id}:${choice.hint}`).join('|');
    if (group.key === key && !preferred) return;
    const current = preferred ?? form.elements[name]?.value;
    const selected = choices.some(choice => choice.id === current) ? current : 'original';
    group.root.replaceChildren(...choices.map(choice => segment(name, choice, choice.id === selected, locked)));
    group.key = key;
  }

  function targetInMib() {
    const value = parseTargetMib(target.value);
    return value ? String(value * Number(target.dataset.unitMib || 1)) : target.value;
  }

  function readOptions() {
    return {
      mode: form.elements.mode.value,
      quality: form.elements.quality.value,
      target_mib: targetInMib(),
      resolution: form.elements.resolution?.value || 'original',
      fps: form.elements.fps?.value || 'original',
      remove_audio: form.elements.remove_audio.checked
    };
  }

  function renderChips() {
    const values = sizePresets(range);
    const key = values.join('|');
    if (key !== chipsKey) {
      chips = values.map(chipButton);
      chipsRoot.replaceChildren(...chips);
      chipsKey = key;
    }
    const current = parseTargetMib(target.value);
    chips.forEach(chip => {
      chip.setAttribute('aria-pressed', String(Number(chip.dataset.sizePreset) === current));
      chip.disabled = locked;
    });
    slider.disabled = locked || !range?.usable;
  }

  function limitLabel(value, sizeBytes) {
    return `${formatTarget(value)} ${range.unit.label} · ${Math.round(value * range.unit.mib * MIB / sizeBytes * 100)} %`;
  }

  function renderSize(sizeBytes) {
    const unit = range?.unit ?? targetUnit(null);
    form.querySelector('[data-size-unit]').textContent = unit.label;
    chipsRoot.setAttribute('aria-label', `Atajos de tamaño en ${unit.label}`);
    sliderRow.hidden = !range;
    form.querySelector('[data-size-min]').textContent = range?.usable ? limitLabel(range.min, sizeBytes) : '';
    form.querySelector('[data-size-max]').textContent = range?.usable ? limitLabel(range.max, sizeBytes) : '';
    const current = parseTargetMib(target.value);
    if (range?.usable && current && document.activeElement !== slider) slider.value = String(targetToSlider(current, range));
    renderChips();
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

  function fitTarget(file, sizeBytes, duration) {
    if (!file || !range) return;
    if (file !== lastFile) {
      lastFile = file;
      targetSettled = Boolean(duration);
      target.value = formatTarget(defaultTarget(range, sizeBytes));
      provisionalTarget = target.value;
      return;
    }
    if (targetSettled || !duration) return;
    targetSettled = true;
    if (target.value === provisionalTarget) target.value = formatTarget(defaultTarget(range, sizeBytes));
  }

  function render(entry, details) {
    const info = entry ? details : null;
    const sizeBytes = entry?.file.size ?? null;
    range = targetRange(info, sizeBytes, { remove_audio: form.elements.remove_audio.checked });
    target.dataset.unitMib = String((range?.unit ?? targetUnit(null)).mib);
    fitTarget(entry?.file, sizeBytes, info?.duration);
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
      : `Conserva el audio en ${videoCodecs(entry?.file.name).audio} 128 kbps`;
    target.style.setProperty('--digits', String(Math.max(1, target.value.length)));
    form.querySelector('[data-compress-size-of]').textContent = sizeBytes ? `de ${formatBytes(sizeBytes)}` : '';
    renderSize(sizeBytes);
    form.querySelector('[data-output-name]').textContent = entry ? compressOutputName(entry.file.name) : 'Archivo de salida';
    form.querySelector('[data-output-detail]').textContent = entry ? compressOutputDetail(details, options, entry.file.name) : EMPTY_DETAIL;
    form.querySelector('[data-output-badge]').textContent = entry ? videoFormatName(entry.file.name) : 'Video';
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
      renderChips();
    }
  };
}
