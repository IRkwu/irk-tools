import { clock } from '../../shared/time.js';

const SEEK_STEP_SECONDS = 5;
const RULER_PARTS = 4;
const BAR_WIDTH = 3;
const BAR_GAP = 2;

export function createTranscribeWave({ box, ruler, media, onSeek }) {
  const canvas = box.querySelector('canvas');
  const playhead = box.querySelector('[data-wave-playhead]');
  let peaks = null;
  let duration = 0;

  function draw() {
    if (!peaks || box.hidden) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    const styles = getComputedStyle(box);
    const played = styles.getPropertyValue('--accent').trim();
    const rest = styles.getPropertyValue('--dash').trim();
    const progress = duration ? Math.min(1, (media.currentTime || 0) / duration) : 0;
    const bar = BAR_WIDTH * ratio;
    const step = bar + BAR_GAP * ratio;
    const count = Math.max(1, Math.floor(width / step));
    context.clearRect(0, 0, width, height);
    for (let index = 0; index < count; index += 1) {
      const first = Math.floor(index / count * peaks.length);
      const last = Math.max(first + 1, Math.ceil((index + 1) / count * peaks.length));
      let peak = 0;
      for (let position = first; position < last && position < peaks.length; position += 1) peak = Math.max(peak, peaks[position]);
      const barHeight = Math.max(2 * ratio, peak * (height - 16 * ratio));
      context.fillStyle = (index + 0.5) / count <= progress ? played : rest;
      context.fillRect(index * step, (height - barHeight) / 2, bar, barHeight);
    }
  }

  function paint() {
    const time = Number.isFinite(media.currentTime) ? media.currentTime : 0;
    playhead.style.left = `${duration ? Math.min(1, time / duration) * 100 : 0}%`;
    box.setAttribute('aria-valuemax', String(Math.round(duration)));
    box.setAttribute('aria-valuenow', String(Math.round(time)));
    box.setAttribute('aria-valuetext', `${clock(time)} de ${clock(duration)}`);
    draw();
  }

  function renderRuler() {
    const visible = Boolean(peaks) && duration > 0;
    ruler.hidden = !visible;
    ruler.replaceChildren(...(visible ? Array.from({ length: RULER_PARTS + 1 }, (_, index) => {
      const mark = document.createElement('span');
      mark.textContent = clock(duration * index / RULER_PARTS);
      mark.style.left = `${index / RULER_PARTS * 100}%`;
      return mark;
    }) : []));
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
    setPeaks(next) {
      peaks = Array.isArray(next) && next.length ? next : null;
      box.hidden = !peaks;
      renderRuler();
      paint();
    },
    setDuration(next) {
      duration = Number.isFinite(next) && next > 0 ? next : 0;
      renderRuler();
      paint();
    },
    paint,
    hasPeaks: () => Boolean(peaks)
  };
}
