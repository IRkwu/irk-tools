import { APIError, delay, waitForJob } from '../../shared/api.js';

const RETRY_MS = 3000;
const FINISHED = new Set(['completed', 'failed', 'cancelled']);

const isMissing = error => error.status === 404;

export async function untilAnswered(request, { signal, isFinal = isMissing } = {}) {
  while (true) {
    try {
      return await request();
    } catch (error) {
      if (!(error instanceof APIError) || isFinal(error)) throw error;
      await delay(RETRY_MS, signal);
    }
  }
}

export function followJob(id, onUpdate, signal) {
  let finished = false;
  const wait = () => waitForJob(id, job => {
    finished = FINISHED.has(job.status);
    onUpdate(job);
  }, signal);
  return untilAnswered(wait, { signal, isFinal: error => finished || isMissing(error) });
}
