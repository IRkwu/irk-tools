export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  const paddedMinutes = String(minutes).padStart(2, '0');
  return hours > 0 ? `${hours}:${paddedMinutes}:${rest}` : `${paddedMinutes}:${rest}`;
}
