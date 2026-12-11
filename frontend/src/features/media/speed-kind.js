export const SPEED_KINDS = ['video', 'audio'];
export const SPEED_KIND_TOOLS = { video: 'speed', audio: 'speed_audio' };
export const SPEED_TOOLS = new Set(Object.values(SPEED_KIND_TOOLS));
const KEY = 'tools-speed-kind';

export function readSpeedKind(storage) {
  try {
    const value = storage?.getItem(KEY);
    return SPEED_KINDS.includes(value) ? value : 'video';
  } catch {
    return 'video';
  }
}

export function writeSpeedKind(storage, kind) {
  if (!SPEED_KINDS.includes(kind)) return;
  try {
    storage?.setItem(KEY, kind);
  } catch {
  }
}

export function speedKindOfTool(tool) {
  return SPEED_KINDS.find(kind => SPEED_KIND_TOOLS[kind] === tool) ?? null;
}
