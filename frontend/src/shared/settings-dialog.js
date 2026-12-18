import { REMOTE_FILES_NOTE, readDropSettings, settingsDetails, writeDropSettings } from './drop-settings.js';
import { createOptionPicker } from './option-picker.js';
import { REMEMBER_DETAILS, readRememberOptions, writeRememberOptions } from './remembered-options.js';

export function infoPlacement(box, viewportWidth, viewportHeight) {
  const width = Math.min(320, viewportWidth - 32);
  const centered = box.left + box.width / 2 - width / 2;
  return {
    left: `${Math.min(Math.max(16, centered), viewportWidth - width - 16)}px`,
    top: `${box.bottom + 6}px`,
    maxHeight: `${viewportHeight - box.bottom - 16}px`
  };
}

function themeChips(family) {
  const box = document.createElement('span');
  box.className = 'theme-chips';
  box.setAttribute('aria-hidden', 'true');
  for (const [page, accent] of [family.light, family.dark]) {
    const chip = document.createElement('span');
    chip.className = 'theme-chip';
    chip.style.background = page;
    chip.style.setProperty('--chip-accent', accent);
    box.append(chip);
  }
  return box;
}

function bindAppearance(dialog, theme) {
  dialog.querySelector('input[name="theme_family"]').value = theme.current().family;
  createOptionPicker({
    root: dialog.querySelector('#theme-picker'),
    options: theme.FAMILIES,
    inputName: 'theme_family',
    idPrefix: 'theme',
    label: 'Tema',
    lead: themeChips,
    floating: true,
    onChange: family => theme.setChoice({ family })
  });
  dialog.querySelectorAll('input[name="theme_mode"]').forEach(input => {
    input.checked = input.value === theme.current().mode;
    input.addEventListener('change', () => theme.setChoice({ mode: input.value }));
  });
}

function bindInfo(dialog) {
  const popover = dialog.querySelector('#drag-info');
  const button = dialog.querySelector('[popovertarget="drag-info"]');
  popover.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') Object.assign(popover.style, infoPlacement(button.getBoundingClientRect(), innerWidth, innerHeight));
  });
  dialog.addEventListener('close', () => { if (popover.matches(':popover-open')) popover.hidePopover(); });
}

export function createSettingsDialog({ dialog, openButton, storage, onChange, theme }) {
  const dropSwitch = dialog.querySelector('#drag-switch');
  const warnSwitch = dialog.querySelector('#warn-switch');
  const remote = dialog.dataset.remote === 'true';
  let settings = readDropSettings(storage);

  function effective() {
    return remote ? { ...settings, dropEnabled: true } : settings;
  }

  function render() {
    const details = settingsDetails(settings, remote);
    dropSwitch.checked = remote || settings.dropEnabled;
    dropSwitch.disabled = remote;
    dropSwitch.closest('.switch-card').classList.toggle('is-disabled', remote);
    warnSwitch.checked = settings.heavyWarning;
    warnSwitch.disabled = details.warningDisabled;
    dialog.querySelector('#warn-card').classList.toggle('is-disabled', details.warningDisabled);
    dialog.querySelector('#drag-detail').textContent = details.drop;
    dialog.querySelector('#warn-detail').textContent = details.warning;
  }

  function update(next) {
    settings = { ...settings, ...next };
    writeDropSettings(storage, settings);
    render();
    onChange(effective());
  }

  dropSwitch.addEventListener('change', () => update({ dropEnabled: dropSwitch.checked }));
  warnSwitch.addEventListener('change', () => update({ heavyWarning: warnSwitch.checked }));
  openButton.addEventListener('click', () => dialog.showModal());
  bindAppearance(dialog, theme);
  bindInfo(dialog);
  const rememberSwitch = dialog.querySelector('#remember-switch');
  const rememberDetail = dialog.querySelector('#remember-detail');
  function renderRemember() {
    const enabled = readRememberOptions(storage);
    rememberSwitch.checked = enabled;
    rememberDetail.textContent = enabled ? REMEMBER_DETAILS.on : REMEMBER_DETAILS.off;
  }
  rememberSwitch.addEventListener('change', () => {
    writeRememberOptions(storage, rememberSwitch.checked);
    renderRemember();
  });
  renderRemember();
  const remoteNote = dialog.querySelector('#remote-files-note');
  remoteNote.textContent = REMOTE_FILES_NOTE;
  remoteNote.hidden = !remote;
  render();

  return {
    current: effective,
    disableHeavyWarning: () => update({ heavyWarning: false })
  };
}
