import { bindVolumeControls } from '../../shared/media-controls.js';
import { clock } from '../../shared/time.js';

const PLAY_PATH = 'm8 5 11 7-11 7Z';
const PAUSE_PATH = 'M7 5h4v14H7zM13 5h4v14h-4z';

export function createMediaPlayer({ root, media, onPlayError }) {
  const surface = root.querySelector('[data-trim-surface]');
  const clockLabel = root.querySelector('[data-trim-clock]');
  const seek = root.querySelector('[data-media-seek]');
  const toggles = [...root.querySelectorAll('[data-media-toggle]')];
  const playIcons = [...root.querySelectorAll('[data-play-icon]')];
  let duration = 0;
  let animation = 0;

  function paint() {
    const current = Number.isFinite(media.currentTime) ? media.currentTime : 0;
    clockLabel.textContent = `${clock(current)} / ${clock(duration)}`;
    seek.max = String(duration);
    seek.value = String(Math.min(current, duration));
    seek.setAttribute('aria-valuetext', clock(current));
    const path = media.paused ? PLAY_PATH : PAUSE_PATH;
    playIcons.forEach(icon => icon.setAttribute('d', path));
    toggles.forEach(button => button.setAttribute('aria-label', media.paused ? 'Reproducir' : 'Pausar'));
  }

  function runFrame() {
    if (media.paused) {
      animation = 0;
      return;
    }
    paint();
    animation = requestAnimationFrame(runFrame);
  }

  async function togglePlayback() {
    if (!media.paused) {
      media.pause();
      return;
    }
    try {
      if (media.ended) media.currentTime = 0;
      await media.play();
    } catch (error) {
      if (error?.name !== 'AbortError') onPlayError('No se pudo reproducir el archivo.');
    }
  }

  function load(nextDuration) {
    duration = nextDuration;
    surface.hidden = false;
    paint();
  }

  function reset() {
    duration = 0;
    surface.hidden = true;
    paint();
  }

  toggles.forEach(button => button.addEventListener('click', togglePlayback));
  seek.addEventListener('input', () => {
    media.currentTime = Number(seek.value);
    paint();
  });
  media.addEventListener('play', () => {
    paint();
    if (!animation) animation = requestAnimationFrame(runFrame);
  });
  media.addEventListener('pause', paint);
  media.addEventListener('ended', paint);
  media.addEventListener('seeked', paint);
  bindVolumeControls(root, media);
  paint();

  return { load, reset };
}
