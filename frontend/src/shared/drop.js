export function bindDropZone(zone, tool, onFiles, canAccept = () => true) {
  zone.addEventListener('dragover', event => {
    event.preventDefault();
    if (canAccept()) zone.classList.add('is-dragging');
    else zone.classList.remove('is-dragging');
  });

  zone.addEventListener('dragleave', event => {
    if (!zone.contains(event.relatedTarget)) zone.classList.remove('is-dragging');
  });

  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('is-dragging');
    if (!canAccept()) return;
    onFiles(tool, event.dataTransfer?.files || []);
  });
}
