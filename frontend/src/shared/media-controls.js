const IDLE_MS = 2500;

export function bindVolumeControls(root, media) {
  const muteButton = root.querySelector('[data-trim-mute]');
  const volume = root.querySelector('[data-trim-volume]');
  const fullscreen = root.querySelector('[data-trim-fullscreen]');
  const stage = root;
  let idleTimer = 0;
  let touchRevealing = false;

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else stage.requestFullscreen?.();
  }

  function wake() {
    stage.classList.remove('is-idle');
    clearTimeout(idleTimer);
    if (document.fullscreenElement === stage) idleTimer = setTimeout(() => stage.classList.add('is-idle'), IDLE_MS);
  }

  function syncFullscreen() {
    fullscreen?.setAttribute('aria-label', document.fullscreenElement === stage ? 'Salir de pantalla completa' : 'Pantalla completa');
    wake();
  }

  muteButton.addEventListener('click', () => {
    media.muted = !media.muted;
    muteButton.setAttribute('aria-pressed', String(media.muted));
    muteButton.setAttribute('aria-label', media.muted ? 'Activar sonido' : 'Silenciar');
  });
  volume.addEventListener('input', () => {
    media.volume = Number(volume.value) / 100;
  });
  fullscreen?.addEventListener('click', toggleFullscreen);
  root.querySelector('.trim-player-hit')?.addEventListener('dblclick', toggleFullscreen);
  stage.addEventListener('pointerdown', event => {
    touchRevealing = event.pointerType === 'touch' && stage.classList.contains('is-idle');
    wake();
  }, true);
  stage.addEventListener('click', event => {
    if (!touchRevealing) return;
    touchRevealing = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  stage.addEventListener('pointermove', wake);
  stage.addEventListener('keydown', wake);
  document.addEventListener('fullscreenchange', syncFullscreen);
  media.volume = Number(volume.value) / 100;
}
