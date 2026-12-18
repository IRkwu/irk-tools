export const HEAVY_FILE_BYTES = 5 * 1024 ** 3;
export const DROP_BLOCKED_MESSAGE = 'Arrastrar está desactivado en Ajustes. Usa «Seleccionar archivo».';
export const DROP_OFF_NOTE = 'Arrastrar está desactivado en Ajustes.';

const KEYS = { dropEnabled: 'tools-drop-enabled', heavyWarning: 'tools-heavy-warning' };
const MEDIA_TOOLS = new Set(['audio', 'trim', 'compress', 'speed', 'speed_audio', 'trim_audio', 'transcribe', 'convert_video', 'subtitles']);
const AUDIO_TOOLS = new Set(['trim_audio', 'transcribe', 'speed_audio']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'flac', 'ogg', 'opus', 'aac']);

function readFlag(storage, key) {
  try {
    return storage?.getItem(key) !== 'false';
  } catch {
    return true;
  }
}

export function readDropSettings(storage) {
  return { dropEnabled: readFlag(storage, KEYS.dropEnabled), heavyWarning: readFlag(storage, KEYS.heavyWarning) };
}

export function writeDropSettings(storage, settings) {
  try {
    storage?.setItem(KEYS.dropEnabled, String(settings.dropEnabled));
    storage?.setItem(KEYS.heavyWarning, String(settings.heavyWarning));
  } catch {
  }
}

export function fileKind(tool, name) {
  if (tool === 'transcribe' && name !== undefined) {
    return AUDIO_EXTENSIONS.has(String(name).split('.').pop().toLowerCase()) ? 'audio' : 'video';
  }
  return AUDIO_TOOLS.has(tool) ? 'audio' : 'video';
}

export function dropDecision(tool, files, settings) {
  if (files.length === 0) return 'accept';
  if (!MEDIA_TOOLS.has(tool)) return 'accept';
  if (!settings.dropEnabled) return 'blocked';
  if (settings.heavyWarning && [...files].some(item => item.size > HEAVY_FILE_BYTES)) return 'warn';
  return 'accept';
}

export const REMOTE_FILES_NOTE = 'En este dispositivo los archivos siempre se suben por la red al PC.';

export function heavyFileText({ kind, sizeLabel, remote = false }) {
  const title = `Este ${kind} pesa ${sizeLabel}`;
  if (remote) {
    return {
      title,
      lead: 'Se sube por la red al PC antes de poder verlo y procesarlo.',
      upload: 'Por Wi-Fi puede tardar bastante. Mantén esta pestaña abierta.'
    };
  }
  return {
    title,
    upload: `Primero se sube una copia completa de ${sizeLabel} y recién después se procesa. Puede tardar varios minutos y ocupa ese espacio mientras dura el trabajo.`
  };
}

export function settingsDetails(settings, remote = false) {
  if (remote) {
    return {
      drop: 'Arrastrar y seleccionar suben el archivo',
      warning: settings.heavyWarning ? 'Avisa antes de subir los de más de 5 GiB' : 'No se mostrará ningún aviso',
      warningDisabled: false
    };
  }
  return {
    drop: settings.dropEnabled ? 'Puedes soltar archivos o usar «Seleccionar archivo»' : 'Solo con «Seleccionar archivo»',
    warning: !settings.dropEnabled
      ? 'No aplica con el arrastre desactivado'
      : settings.heavyWarning ? 'Recomienda seleccionar los de más de 5 GiB' : 'No se mostrará ningún aviso',
    warningDisabled: !settings.dropEnabled
  };
}
