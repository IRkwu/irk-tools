const STORAGE_KEY = 'irk-tools:subtitles-job';

export function createJobMemory(storage) {
  function read() {
    try {
      return JSON.parse(storage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  }

  return {
    read,
    write(job, project) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify({ job, project }));
      } catch {
      }
    },
    clear(job) {
      if (read()?.job === job) storage.removeItem(STORAGE_KEY);
    }
  };
}
