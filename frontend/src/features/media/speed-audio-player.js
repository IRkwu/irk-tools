import { bindVolumeControls } from '../../shared/media-controls.js';
import { createSeekWave } from '../../shared/seek-wave.js';
import { loadPeaks } from '../../shared/waveform.js';

const PLAY_ICON = 'm8 5 11 7-11 7Z';
const PAUSE_ICON = 'M7 5h4v14H7zM13 5h4v14h-4z';

export function createSpeedAudioPlayer({ root, media, clock, onDuration, load = loadPeaks }) {
  const playButton = root.querySelector('[data-audio-toggle]');
  const playIcon = root.querySelector('[data-play-icon]');
  const clockLabel = root.querySelector('[data-trim-clock]');
  const warning = root.querySelector('[data-preview-warning]');
  let frame = 0;
  let peaksRequest = null;
  let locked = false;

  const wave = createSeekWave({
    box: root.querySelector('[data-wave-track]'),
    ruler: root.querySelector('[data-wave-ruler]'),
    media,
    onSeek: time => {
      media.currentTime = time;
      sync();
    }
  });
  bindVolumeControls(root, media);

  function duration() {
    const value = Number(media.duration);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function sync() {
    clockLabel.textContent = `${clock(media.currentTime || 0)} / ${clock(duration())}`;
    playButton.disabled = locked || !duration();
    playIcon.setAttribute('d', media.paused ? PLAY_ICON : PAUSE_ICON);
    playButton.setAttribute('aria-label', media.paused ? 'Reproducir' : 'Pausar');
    wave.paint();
  }

  function tick() {
    sync();
    frame = media.paused ? 0 : requestAnimationFrame(tick);
  }

  function stopWave() {
    peaksRequest?.abort();
    peaksRequest = null;
    wave.setPeaks(null);
    wave.setLoading(false);
  }

  async function loadWave(entry) {
    stopWave();
    if (!entry?.localToken) return;
    const controller = new AbortController();
    peaksRequest = controller;
    wave.setLoading(true);
    try {
      const peaks = await load('speed_audio', entry, controller.signal);
      if (peaksRequest === controller) wave.setPeaks(peaks);
    } catch {
      if (peaksRequest === controller) wave.setPeaks(null);
    } finally {
      if (peaksRequest === controller) {
        peaksRequest = null;
        wave.setLoading(false);
      }
    }
  }

  playButton.addEventListener('click', async () => {
    if (media.paused) await media.play().catch(() => {});
    else media.pause();
    sync();
  });
  ['timeupdate', 'play', 'pause', 'ended', 'seeked'].forEach(name => media.addEventListener(name, sync));
  media.addEventListener('play', () => {
    if (!frame) frame = requestAnimationFrame(tick);
  });
  media.addEventListener('loadedmetadata', () => {
    wave.setDuration(duration());
    sync();
    onDuration(duration());
  });
  media.addEventListener('error', () => {
    if (media.getAttribute('src')) warning.hidden = false;
  });

  return {
    setSource(url, entry) {
      media.pause();
      warning.hidden = true;
      wave.setDuration(0);
      media.src = url;
      media.load();
      loadWave(entry);
      sync();
    },
    reloadWave(entry) {
      loadWave(entry);
    },
    reset() {
      stopWave();
      warning.hidden = true;
      wave.setDuration(0);
      media.pause();
      media.removeAttribute('src');
      media.load();
      sync();
    },
    pause() {
      media.pause();
      sync();
    },
    setDisabled(disabled) {
      locked = disabled;
      if (disabled) media.pause();
      sync();
    }
  };
}
