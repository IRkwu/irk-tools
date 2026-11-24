export const WORD_HOLD_SECONDS = 0.18;
const FOLLOW_OFFSET_PX = 24;
const FOLLOW_BOTTOM_MARGIN_PX = 40;

export function buildTimeline(segments) {
  const timeline = [];
  segments.forEach((segment, segmentIndex) => {
    const words = segment.words ?? [];
    if (!words.length) {
      timeline.push({ start: segment.start, end: segment.end, segment: segmentIndex, word: -1 });
      return;
    }
    words.forEach(([, start, end], wordIndex) => {
      timeline.push({ start, end, segment: segmentIndex, word: wordIndex });
    });
  });
  return timeline;
}

export function activeEntry(timeline, time) {
  let low = 0;
  let high = timeline.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (timeline[middle].start <= time) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const entry = timeline[found];
  return entry && time <= entry.end + WORD_HOLD_SECONDS ? entry : null;
}

export function followRow(box, row) {
  const boxRect = box.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (rowRect.top >= boxRect.top && rowRect.bottom <= boxRect.bottom - FOLLOW_BOTTOM_MARGIN_PX) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.scrollTo({ top: box.scrollTop + rowRect.top - boxRect.top - FOLLOW_OFFSET_PX, behavior: reduced ? 'auto' : 'smooth' });
}
