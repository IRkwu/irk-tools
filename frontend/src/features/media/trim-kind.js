export const TRIM_KINDS = ['video', 'audio'];
export const TRIM_KIND_TOOLS = { video: 'trim', audio: 'trim_audio' };
export const TRIM_TOOLS = new Set(Object.values(TRIM_KIND_TOOLS));
const KEY = 'tools-trim-kind';

export function readTrimKind(storage) {
  try {
    const value = storage?.getItem(KEY);
    return TRIM_KINDS.includes(value) ? value : 'video';
  } catch {
    return 'video';
  }
}

export function writeTrimKind(storage, kind) {
  if (!TRIM_KINDS.includes(kind)) return;
  try {
    storage?.setItem(KEY, kind);
  } catch {
  }
}

export function trimKindOfTool(tool) {
  return TRIM_KINDS.find(kind => TRIM_KIND_TOOLS[kind] === tool) ?? null;
}
