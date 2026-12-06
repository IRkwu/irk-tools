export const CONVERT_KINDS = ['image', 'audio', 'video'];
export const KIND_TOOLS = { image: 'images', audio: 'convert_audio', video: 'convert_video' };
export const CONVERT_TOOLS = new Set(Object.values(KIND_TOOLS));
const KEY = 'tools-convert-kind';

export function readConvertKind(storage) {
  try {
    const value = storage?.getItem(KEY);
    return CONVERT_KINDS.includes(value) ? value : 'image';
  } catch {
    return 'image';
  }
}

export function writeConvertKind(storage, kind) {
  if (!CONVERT_KINDS.includes(kind)) return;
  try {
    storage?.setItem(KEY, kind);
  } catch {
  }
}

export function kindOfTool(tool) {
  return CONVERT_KINDS.find(kind => KIND_TOOLS[kind] === tool) ?? null;
}
