import { icon, registerIcons } from '../../shared/dom.js';

registerIcons({
  play: '<path d="m8 5 11 7-11 7Z"/>',
  pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>'
});

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function extensionLabel(name) {
  const parts = name.split('.');
  return parts.length > 1 ? parts.pop().toUpperCase() : 'AUDIO';
}

export function measureDuration(entry, onReady) {
  const probe = document.createElement('audio');
  probe.preload = 'metadata';
  const finish = () => {
    probe.removeAttribute('src');
    probe.load();
  };
  probe.addEventListener('loadedmetadata', () => {
    const duration = Number(probe.duration);
    if (Number.isFinite(duration) && duration > 0) entry.duration = duration;
    finish();
    onReady();
  }, { once: true });
  probe.addEventListener('error', finish, { once: true });
  probe.src = entry.url;
}

export function createAudioBatch({ list, player, clock, formatBytes }) {
  let entries = [];
  let playing = null;

  function paint(button, entry) {
    const active = entry === playing;
    const glyph = icon(active ? 'pause' : 'play');
    glyph.classList.add('icon-solid');
    button.replaceChildren(glyph);
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', `${active ? 'Pausar' : 'Escuchar'} ${entry.file.name}`);
  }

  function refresh() {
    list.querySelectorAll('[data-play-audio]').forEach(button => {
      const entry = entries[Number(button.dataset.playAudio)];
      if (entry) paint(button, entry);
    });
  }

  function stop() {
    if (!playing) return;
    playing = null;
    player.pause();
    player.removeAttribute('src');
    player.load();
    refresh();
  }

  function item(entry, index) {
    const row = node('li', 'file-item');
    const thumb = node('span', 'file-thumb', extensionLabel(entry.file.name));
    thumb.setAttribute('aria-hidden', 'true');
    const copy = node('span', 'file-copy');
    const name = node('strong', '', entry.file.name);
    name.title = entry.file.name;
    const meta = [entry.duration > 0 ? clock(entry.duration) : '', formatBytes(entry.file.size)].filter(Boolean).join(' · ');
    copy.append(name, node('small', 'file-meta', meta));
    const listen = node('button', 'mini-play');
    listen.type = 'button';
    listen.dataset.playAudio = String(index);
    paint(listen, entry);
    const remove = node('button', 'remove-file', 'Quitar');
    remove.type = 'button';
    remove.dataset.removeFile = 'convert_audio';
    remove.dataset.entryIndex = String(index);
    remove.setAttribute('aria-label', `Quitar ${entry.file.name}`);
    const actions = node('span', 'file-item-actions');
    actions.append(listen, remove);
    row.append(thumb, copy, actions);
    return row;
  }

  list.addEventListener('click', event => {
    const button = event.target.closest('[data-play-audio]');
    if (!button) return;
    const entry = entries[Number(button.dataset.playAudio)];
    if (!entry?.url) return;
    if (playing === entry) {
      stop();
      return;
    }
    stop();
    playing = entry;
    player.src = entry.url;
    player.play().catch(() => {
      if (playing === entry) stop();
    });
    refresh();
  });
  player.addEventListener('ended', stop);

  return {
    render(nextEntries) {
      entries = nextEntries;
      if (playing && !entries.includes(playing)) stop();
      const focused = list.contains(document.activeElement) ? document.activeElement.dataset.playAudio : undefined;
      list.replaceChildren(...entries.map(item));
      if (focused !== undefined) list.querySelector(`[data-play-audio="${focused}"]`)?.focus();
    },
    stop
  };
}
