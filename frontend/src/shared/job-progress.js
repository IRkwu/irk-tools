const MIN_SAMPLE_MS = 2000;

export function formatRemaining(seconds) {
  const rounded = Math.max(Math.ceil(seconds / 5) * 5, 5);
  if (rounded < 60) return `quedan unos ${rounded} s`;
  const minutes = Math.max(Math.round(seconds / 60), 1);
  if (minutes === 1) return 'queda cerca de 1 min';
  if (minutes < 60) return `quedan unos ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const time = rest ? `${hours} h ${rest} min` : `${hours} h`;
  return hours === 1 ? `queda cerca de ${time}` : `quedan unas ${time}`;
}

export function createRemainingEstimator() {
  let anchor = null;
  return {
    reset() {
      anchor = null;
    },
    update(progress, now = Date.now()) {
      if (!(progress > 0)) return null;
      if (!anchor || progress < anchor.progress) {
        anchor = { progress, time: now };
        return null;
      }
      const elapsed = now - anchor.time;
      const advanced = progress - anchor.progress;
      if (elapsed < MIN_SAMPLE_MS || advanced <= 0) return null;
      return (100 - progress) * (elapsed / advanced) / 1000;
    }
  };
}

export function progressNote({ progress, detail, remaining, waitingNote }) {
  if (!(progress > 0) || !detail) return waitingNote;
  if (progress >= 99) return `${detail} · finalizando…`;
  return `${detail} · ${remaining === null ? 'calculando tiempo…' : formatRemaining(remaining)}`;
}

export function createJobProgress(root) {
  const label = root.querySelector('#job-progress-label');
  const valueLabel = root.querySelector('#job-progress-value');
  const bar = root.querySelector('#job-progress-bar');
  const fill = root.querySelector('#job-progress-fill');
  const note = root.querySelector('#job-progress-note');
  const estimator = createRemainingEstimator();
  let waitingNote = '';

  function paint(progress, text) {
    const value = Math.round(progress);
    valueLabel.textContent = `${value} %`;
    bar.setAttribute('aria-valuenow', String(value));
    fill.style.width = `${value}%`;
    note.textContent = text;
  }

  return {
    begin(text, initialNote) {
      estimator.reset();
      waitingNote = initialNote;
      label.textContent = text;
      paint(0, initialNote);
    },
    update(progress, detail) {
      const remaining = estimator.update(progress);
      paint(progress, progressNote({ progress, detail, remaining, waitingNote }));
    },
    setVisible(visible) {
      root.hidden = !visible;
    }
  };
}
