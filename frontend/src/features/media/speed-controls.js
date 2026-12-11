import { addsSecondSeparator, sanitizeTarget } from './compress-options.js';
import {
  AUDIO_EMPTY_DETAIL, MAX_SPEED, MIN_SPEED, SPEED_PRESETS, audioExtension, audioNote, audioSpeedOutputDetail, audioSpeedOutputName, effectiveAudio,
  estimateAudioSpeedBytes, estimateSpeedBytes, formatSpeed, hasAudio, parseSpeed, previewHint, sliderToSpeed,
  speedOutputDetail, speedOutputName, speedProblem, speedToSlider, speedWord
} from './speed-options.js';
import { videoFormatName } from './video-output.js';

const EMPTY_DETAIL = 'Mismo formato que el original · El resultado listo se mostrará en el panel lateral.';

export function createSpeedControls({ form, media, clock, formatBytes, kind = 'video' }) {
  const audioOnly = kind === 'audio';
  const field = form.elements.speed;
  const slider = form.querySelector('[data-speed-slider]');
  const chipsRoot = form.querySelector(audioOnly ? '#speed-audio-chips' : '#speed-chips');
  const muteButton = form.querySelector('[data-trim-mute]');
  const audioInputs = [...form.querySelectorAll('input[name="audio"]')];
  let locked = false;
  let chosenAudio = 'keep';
  let silenced = false;

  function setSpeed(value) {
    field.value = formatSpeed(value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const chips = SPEED_PRESETS.map(value => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.speedPreset = String(value);
    button.textContent = `${formatSpeed(value)}×`;
    button.addEventListener('click', () => setSpeed(value));
    return button;
  });
  chipsRoot.replaceChildren(...chips);

  field.addEventListener('beforeinput', event => {
    if (event.inputType === 'insertText' && addsSecondSeparator(field.value, field.selectionStart ?? 0, field.selectionEnd ?? 0, event.data)) event.preventDefault();
  });
  field.addEventListener('input', () => {
    const clean = sanitizeTarget(field.value);
    if (clean === field.value) return;
    const caret = sanitizeTarget(field.value.slice(0, field.selectionStart ?? field.value.length)).length;
    field.value = clean;
    field.setSelectionRange?.(caret, caret);
  });
  slider.addEventListener('input', () => setSpeed(sliderToSpeed(Number(slider.value))));
  audioInputs.forEach(input => {
    const choose = () => {
      if (input.checked) chosenAudio = input.value;
    };
    input.addEventListener('input', choose);
    input.addEventListener('change', choose);
  });

  function setMuted(muted) {
    media.muted = muted;
    muteButton.setAttribute('aria-pressed', String(muted));
    muteButton.setAttribute('aria-label', muted ? 'Activar sonido' : 'Silenciar');
  }

  function syncPreview(speed, audio) {
    if (speed !== null) {
      media.defaultPlaybackRate = speed;
      media.playbackRate = speed;
    }
    media.preservesPitch = audio !== 'follow';
    if (audio === 'none' && !silenced) {
      silenced = true;
      setMuted(true);
    } else if (audio !== 'none' && silenced) {
      silenced = false;
      setMuted(false);
    }
  }

  function render(entry, details) {
    const info = entry ? details : null;
    const parsed = parseSpeed(field.value);
    const speed = parsed !== null && parsed >= MIN_SPEED && parsed <= MAX_SPEED ? parsed : null;
    const withAudio = audioOnly || hasAudio(info);
    const audio = audioOnly ? chosenAudio : effectiveAudio(info, chosenAudio);
    audioInputs.forEach(input => {
      input.checked = input.value === audio;
      input.disabled = locked || !withAudio;
    });
    field.style.setProperty('--digits', String(Math.max(1, field.value.length)));
    form.querySelector('[data-speed-word]').textContent = speed === null ? '' : speedWord(speed);
    if (speed !== null && document.activeElement !== slider) slider.value = String(speedToSlider(speed));
    chips.forEach(chip => {
      chip.setAttribute('aria-pressed', String(Number(chip.dataset.speedPreset) === speed));
      chip.disabled = locked;
    });
    slider.disabled = locked;
    const note = form.querySelector('[data-speed-audio-note]');
    note.textContent = audioNote(speed, audio, withAudio);
    note.hidden = !note.textContent;
    const badge = form.querySelector('[data-speed-badge]');
    badge.textContent = speed === null ? '' : `${formatSpeed(speed)}×`;
    badge.hidden = speed === null;
    const hint = form.querySelector('[data-speed-preview-hint]');
    hint.textContent = entry && speed !== null ? previewHint(speed, audio) : '';
    hint.hidden = !hint.textContent;
    syncPreview(speed, audio);
    const ready = Boolean(entry) && speed !== null;
    const options = { speed, audio };
    form.querySelector('[data-output-name]').textContent = ready
      ? (audioOnly ? audioSpeedOutputName(entry.file.name, speed) : speedOutputName(entry.file.name, speed))
      : 'Archivo de salida';
    form.querySelector('[data-output-detail]').textContent = ready
      ? (audioOnly ? audioSpeedOutputDetail(entry.file.name, options) : speedOutputDetail(info, options, entry.file.name))
      : (audioOnly ? AUDIO_EMPTY_DETAIL : EMPTY_DETAIL);
    form.querySelector('[data-output-badge]').textContent = audioOnly
      ? (entry ? (audioExtension(entry.file.name) ?? 'audio').toUpperCase() : 'Audio')
      : (entry ? videoFormatName(entry.file.name) : 'Video');
    const duration = info?.duration;
    const knownDuration = Number.isFinite(duration) && duration > 0;
    form.querySelector('[data-stat-duration]').textContent = knownDuration ? clock(duration) : '—';
    form.querySelector('[data-stat-new]').textContent = knownDuration && speed !== null ? clock(duration / speed) : '—';
    const bytes = !ready ? null : audioOnly
      ? estimateAudioSpeedBytes(entry.file.name, info, entry.file.size, speed)
      : estimateSpeedBytes(info, entry.file.size, options);
    form.querySelector('[data-stat-size]').textContent = bytes ? `≈ ${formatBytes(bytes)}` : '—';
  }

  return {
    render,
    problem: entry => entry ? speedProblem(parseSpeed(field.value)) : null,
    setDisabled(disabled) {
      locked = disabled;
      chips.forEach(chip => { chip.disabled = disabled; });
      slider.disabled = disabled;
    }
  };
}
