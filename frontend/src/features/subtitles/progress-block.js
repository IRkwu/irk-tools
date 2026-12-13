import { el } from '../../shared/dom.js';
import { createRemainingEstimator, progressNote } from '../../shared/job-progress.js';

export function createProgressBlock(label) {
  const value = el('b');
  const fill = el('div', { class: 'progress-fill' });
  const track = el('div', { class: 'progress-track', role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill);
  const note = el('p', { class: 'progress-note' });
  const element = el('div', { class: 'progress-block' }, el('div', { class: 'progress-label' }, el('span', {}, label), value), track, note);
  const estimator = createRemainingEstimator();

  function paint(progress, text) {
    const percent = Math.round(progress);
    value.textContent = `${percent} %`;
    track.setAttribute('aria-valuenow', String(percent));
    fill.style.width = `${percent}%`;
    note.textContent = text;
  }

  return {
    element,
    begin(text) {
      estimator.reset();
      paint(0, text);
    },
    update(job) {
      const progress = job.progress ?? 0;
      paint(progress, progressNote({ progress, detail: job.progress_detail || label, remaining: estimator.update(progress), waitingNote: 'Preparando el video.' }));
    }
  };
}
