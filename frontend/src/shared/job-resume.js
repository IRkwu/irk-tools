const STORAGE_KEY = 'irk-tools:last-job';

export function rememberJob(storage, id) {
  try {
    storage.setItem(STORAGE_KEY, id);
  } catch {
  }
}

export function recalledJobId(storage) {
  try {
    return storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function forgetJob(storage) {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
  }
}

const OWN_RESUME_TOOLS = new Set(['transcribe', 'subtitles', 'subtitles_export']);

export function resumableJob(active, stored) {
  return [active, stored].find(job => job && !OWN_RESUME_TOOLS.has(job.tool)) ?? null;
}
