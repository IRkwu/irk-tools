import { transcriptAudioUrl } from './library-api.js';
import { el } from '../../shared/dom.js';
import { activeEntry, buildTimeline } from './library-logic.js';
import { clock } from '../../shared/time.js';

const PLAY_PATH = 'm8 5 11 7-11 7Z';
const PAUSE_PATH = 'M8 5v14M16 5v14';
const MANUAL_SCROLL_HOLD_MS = 4000;
const FOLLOW_OFFSET_PX = 24;
const FOLLOW_BOTTOM_MARGIN_PX = 40;
const WORD_RENDER_MARGIN = '400px 0px';

export function createReaderPlayer(audio) {
  let view = null;
  let frame = 0;
  let loadedId = null;

  function buildRow(segment, index) {
    const label = clock(segment.start);
    return el('div', { class: 'segment', 'data-index': index },
      el('button', { class: 'segment-time', type: 'button', 'data-seek': segment.start, 'aria-label': `Ir a ${label}` }, label),
      el('p', {}, segment.text));
  }

  function wordSpans(index) {
    const known = view.spans.get(index);
    if (known) return known;
    const words = view.segments[index].words ?? [];
    const spans = words.map(([text, start, end]) => el('span', { class: 'word', 'data-seek': start, 'data-end': end }, text));
    if (spans.length) {
      const paragraph = view.rows[index].querySelector('p');
      paragraph.replaceChildren();
      spans.forEach((span, position) => {
        if (position) paragraph.append(' ');
        paragraph.append(span);
      });
    }
    view.spans.set(index, spans);
    return spans;
  }

  function follow(row) {
    if (performance.now() < view.followPausedUntil) return;
    const boxRect = view.box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top >= boxRect.top && rowRect.bottom <= boxRect.bottom - FOLLOW_BOTTOM_MARGIN_PX) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    view.box.scrollTo({ top: view.box.scrollTop + rowRect.top - boxRect.top - FOLLOW_OFFSET_PX, behavior: reduced ? 'auto' : 'smooth' });
  }

  function sync() {
    if (!view) return;
    const time = audio.currentTime || 0;
    view.playIcon.setAttribute('d', audio.paused ? PLAY_PATH : PAUSE_PATH);
    view.playButton.setAttribute('aria-label', audio.paused ? 'Reproducir' : 'Pausar');
    view.timeLabel.textContent = clock(time);
    if (document.activeElement !== view.range || !audio.paused) view.range.value = String(time);
    const entry = view.canPlay ? activeEntry(view.timeline, time) : null;
    const word = entry && entry.word >= 0 ? wordSpans(entry.segment)[entry.word] : null;
    if (word !== view.currentWord) {
      view.currentWord?.classList.remove('is-current');
      word?.classList.add('is-current');
      view.currentWord = word;
    }
    const row = entry ? view.rows[entry.segment] : view.activeRow;
    if (row !== view.activeRow) {
      view.activeRow?.classList.remove('is-active');
      row?.classList.add('is-active');
      view.activeRow = row;
      if (row && !audio.paused) follow(row);
    }
  }

  function tick() {
    sync();
    frame = audio.paused ? 0 : requestAnimationFrame(tick);
  }

  function seek(time) {
    if (!view?.canPlay) return;
    audio.currentTime = time;
    view.followPausedUntil = 0;
    sync();
  }

  function markUnavailable() {
    if (!view) return;
    view.canPlay = false;
    view.playButton.disabled = true;
    view.range.disabled = true;
    view.note.hidden = false;
  }

  function clearSource() {
    loadedId = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  function unmount() {
    audio.pause();
    cancelAnimationFrame(frame);
    frame = 0;
    view?.observer.disconnect();
    view = null;
  }

  function holdFollow() {
    if (view) view.followPausedUntil = performance.now() + MANUAL_SCROLL_HOLD_MS;
  }

  function mount(transcript, elements) {
    unmount();
    const rows = transcript.segments.map(buildRow);
    const fragment = document.createDocumentFragment();
    rows.forEach(row => fragment.append(row));
    elements.box.replaceChildren(fragment);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !view) continue;
        wordSpans(Number(entry.target.dataset.index));
        observer.unobserve(entry.target);
      }
    }, { root: elements.box, rootMargin: WORD_RENDER_MARGIN });
    view = {
      ...elements,
      rows,
      observer,
      segments: transcript.segments,
      timeline: buildTimeline(transcript.segments),
      spans: new Map(),
      currentWord: null,
      activeRow: null,
      followPausedUntil: 0,
      canPlay: transcript.audio_available
    };
    rows.forEach(row => observer.observe(row));
    elements.range.max = String(transcript.duration_seconds);
    elements.playButton.addEventListener('click', () => {
      if (audio.paused) {
        audio.play().catch(error => {
          if (error?.name !== 'AbortError') markUnavailable();
        });
      } else {
        audio.pause();
      }
    });
    elements.range.addEventListener('input', () => seek(Number(elements.range.value)));
    elements.box.addEventListener('click', event => {
      const target = event.target.closest('[data-seek]');
      if (target && !window.getSelection().toString()) seek(Number(target.dataset.seek));
    });
    ['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach(name => {
      elements.box.addEventListener(name, holdFollow, { passive: true });
    });
    if (!view.canPlay) {
      clearSource();
      markUnavailable();
    } else if (loadedId !== transcript.id) {
      loadedId = transcript.id;
      audio.src = transcriptAudioUrl(transcript.id);
      audio.load();
    }
    sync();
  }

  audio.addEventListener('play', () => {
    if (!frame) frame = requestAnimationFrame(tick);
  });
  ['pause', 'ended', 'seeked'].forEach(name => audio.addEventListener(name, sync));
  audio.addEventListener('loadedmetadata', () => {
    if (view && Number.isFinite(audio.duration)) view.range.max = String(audio.duration);
    sync();
  });
  audio.addEventListener('error', () => {
    if (audio.getAttribute('src')) {
      loadedId = null;
      markUnavailable();
    }
  });

  return {
    mount,
    unmount,
    pause: () => audio.pause(),
    release() {
      unmount();
      clearSource();
    }
  };
}
