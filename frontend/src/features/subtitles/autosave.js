export function createAutosave({ send, onState, isConflict = () => false, delay = 600 }) {
  let version = 0;
  let savedVersion = 0;
  let timer = null;
  let running = null;
  let conflict = null;

  async function sendPending() {
    try {
      while (savedVersion < version) {
        const sending = version;
        await send();
        savedVersion = sending;
      }
      onState('saved');
    } catch (error) {
      if (isConflict(error)) conflict = error;
      onState(conflict ? 'conflict' : 'failed');
      throw error;
    } finally {
      running = null;
    }
  }

  function flush() {
    clearTimeout(timer);
    if (conflict) return Promise.reject(conflict);
    if (!running && savedVersion === version) return Promise.resolve();
    running ??= sendPending();
    return running;
  }

  return {
    flush,
    change() {
      version += 1;
      if (conflict) return;
      onState('saving');
      clearTimeout(timer);
      timer = setTimeout(() => flush().catch(() => {}), delay);
    },
    dirty: () => savedVersion < version,
    close: () => clearTimeout(timer)
  };
}
