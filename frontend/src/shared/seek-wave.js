import { clock } from './time.js';
import { drawPeaks, renderRuler } from './wave-track.js';

const SEEK_STEP_SECONDS = 5;

export function createSeekWave({ box, ruler, media, onSeek }) {
  const canvas = box.querySelector('canvas');
  const playhead = box.querySelector('[data-wave-playhead]');
  let peaks = null;
  let duration = 0;

  function progress() {
    const time = Number.isFinite(media.currentTime) ? media.currentTime : 0;
    return duration ? Math.min(1, time / duration) : 0;
  }

  function draw() {
    const played = progress();
    drawPeaks(canvas, duration ? peaks : null, fraction => fraction <= played);
  }

  function paint() {
    const time = Number.isFinite(media.currentTime) ? media.currentTime : 0;
    playhead.style.left = `${progress() * 100}%`;
    box.setAttribute('aria-valuemax', String(Math.round(duration)));
    box.setAttribute('aria-valuenow', String(Math.round(time)));
    box.setAttribute('aria-valuetext', `${clock(time)} de ${clock(duration)}`);
    draw();
  }

  function showRuler() {
    ruler.hidden = !(duration > 0);
    renderRuler(ruler, duration);
  }

  function timeAt(clientX) {
    const rect = box.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration;
  }

  box.addEventListener('pointerdown', event => {
    if (!duration) return;
    box.setPointerCapture(event.pointerId);
    onSeek(timeAt(event.clientX));
  });
  box.addEventListener('pointermove', event => {
    if (box.hasPointerCapture(event.pointerId)) onSeek(timeAt(event.clientX));
  });
  box.addEventListener('keydown', event => {
    if (!duration) return;
    const time = media.currentTime || 0;
    const targets = {
      ArrowLeft: time - SEEK_STEP_SECONDS,
      ArrowDown: time - SEEK_STEP_SECONDS,
      ArrowRight: time + SEEK_STEP_SECONDS,
      ArrowUp: time + SEEK_STEP_SECONDS,
      Home: 0,
      End: duration
    };
    if (!(event.key in targets)) return;
    event.preventDefault();
    onSeek(Math.min(duration, Math.max(0, targets[event.key])));
  });
  new ResizeObserver(draw).observe(box);

  return {
    setLoading(loading) {
      box.classList.toggle('is-loading', loading);
    },
    setPeaks(next) {
      peaks = Array.isArray(next) && next.length ? next : null;
      paint();
    },
    setDuration(next) {
      duration = Number.isFinite(next) && next > 0 ? next : 0;
      showRuler();
      paint();
    },
    paint
  };
}
