const SWITCH_KEY = 'tools-remember-options';
const OPTIONS_KEY = 'tools-options';

export const REMEMBERED_FIELDS = {
  images: ['format', 'quality', 'resize', 'scale', 'strip_metadata'],
  convert_audio: ['format', 'channels', 'strip_metadata'],
  convert_video: ['format', 'quality', 'strip_metadata'],
  audio: ['format'],
  trim: ['mode'],
  trim_audio: ['mode'],
  compress: ['mode', 'quality', 'remove_audio'],
  speed: ['speed', 'audio'],
  speed_audio: ['speed', 'audio'],
  transcribe: ['model', 'language', 'skip_silence', 'device'],
  subtitles: ['model', 'language', 'words']
};

export const REMEMBER_DETAILS = {
  on: 'Cada herramienta abre con las últimas opciones que usaste',
  off: 'Las herramientas abren con sus valores por defecto'
};

const STORABLE = new Set(['string', 'number', 'boolean']);

export function readRememberOptions(storage) {
  try {
    return storage?.getItem(SWITCH_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeRememberOptions(storage, enabled) {
  try {
    if (enabled) {
      storage?.removeItem(SWITCH_KEY);
      return;
    }
    storage?.setItem(SWITCH_KEY, 'off');
    storage?.removeItem(OPTIONS_KEY);
  } catch {
  }
}

function readAll(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(OPTIONS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function pick(tool, values) {
  if (!values || typeof values !== 'object') return {};
  return Object.fromEntries((REMEMBERED_FIELDS[tool] ?? [])
    .filter(name => STORABLE.has(typeof values[name]))
    .map(name => [name, values[name]]));
}

export function readSavedOptions(storage, tool) {
  if (!readRememberOptions(storage)) return {};
  return pick(tool, readAll(storage)[tool]);
}

export function saveOptions(storage, tool, values) {
  if (!readRememberOptions(storage)) return;
  try {
    storage?.setItem(OPTIONS_KEY, JSON.stringify({ ...readAll(storage), [tool]: pick(tool, values) }));
  } catch {
  }
}

const fieldsNamed = (form, name) => [...form.querySelectorAll(`[name="${name}"]`)];

export function captureField(form, tool, name) {
  if (!(REMEMBERED_FIELDS[tool] ?? []).includes(name)) return {};
  const fields = fieldsNamed(form, name);
  if (!fields.length) return {};
  if (fields[0].type === 'radio') {
    const checked = fields.find(item => item.checked);
    return checked ? { [name]: checked.value } : {};
  }
  if (fields[0].type === 'checkbox') return { [name]: fields[0].checked };
  return { [name]: fields[0].value };
}

function fire(element, ...types) {
  for (const type of types) element.dispatchEvent(new Event(type, { bubbles: true }));
}

export function restoreOptions(form, tool, values) {
  for (const name of REMEMBERED_FIELDS[tool] ?? []) {
    if (!(name in values)) continue;
    const fields = fieldsNamed(form, name);
    if (!fields.length) continue;
    const value = values[name];
    const [first] = fields;
    if (first.type === 'radio') {
      const target = fields.find(item => item.value === String(value));
      if (!target || target.disabled || target.checked) continue;
      target.checked = true;
      fire(target, 'change');
    } else if (first.type === 'checkbox') {
      if (typeof value !== 'boolean' || first.checked === value) continue;
      first.checked = value;
      fire(first, 'change');
    } else {
      const text = String(value);
      if (first.value === text) continue;
      if (first.tagName === 'SELECT' && ![...first.options].some(option => option.value === text)) continue;
      first.value = text;
      if (first.type === 'hidden') fire(first, 'change');
      else fire(first, 'input', 'change');
    }
  }
}
