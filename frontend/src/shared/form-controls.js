export function changesToolOptions(target) {
  return !target.closest('.file-input, [data-transcript-control]');
}

export function isControlDisabled(control, activeJob, mediaController) {
  if (control.matches('[data-play-selection]')) {
    const duration = mediaController ? Number(mediaController.element.duration) : NaN;
    return Boolean(activeJob) || !Number.isFinite(duration) || duration <= 0;
  }

  if (control.matches('[data-time-range]')) {
    const duration = mediaController ? Number(mediaController.element.duration) : NaN;
    return Boolean(activeJob)
      || !mediaController
      || mediaController.previewFailed
      || !Number.isFinite(duration)
      || duration <= 0;
  }

  return Boolean(activeJob);
}
