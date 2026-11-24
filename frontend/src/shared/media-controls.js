export function bindVolumeControls(root, media) {
  const muteButton = root.querySelector('[data-trim-mute]');
  const volume = root.querySelector('[data-trim-volume]');
  const fullscreen = root.querySelector('[data-trim-fullscreen]');
  muteButton.addEventListener('click', () => {
    media.muted = !media.muted;
    muteButton.setAttribute('aria-pressed', String(media.muted));
    muteButton.setAttribute('aria-label', media.muted ? 'Activar sonido' : 'Silenciar');
  });
  volume.addEventListener('input', () => {
    media.volume = Number(volume.value) / 100;
  });
  fullscreen?.addEventListener('click', () => media.parentElement.requestFullscreen?.());
  media.volume = Number(volume.value) / 100;
}
