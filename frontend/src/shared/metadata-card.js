import { SAME_LOCKED_DETAIL } from './same-format.js';
import { foundPills, foundStatus, foundTitle, stripDetail } from './metadata-texts.js';

const SVG = 'http://www.w3.org/2000/svg';

function pinIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11Z');
  const dot = document.createElementNS(SVG, 'circle');
  dot.setAttribute('cx', '12');
  dot.setAttribute('cy', '10');
  dot.setAttribute('r', '2');
  svg.append(path, dot);
  return svg;
}

export function createMetadataCard({ root }) {
  const kind = root.dataset.metaCard;
  const detail = root.querySelector('.switch-copy small');
  const input = root.querySelector('input[name="strip_metadata"]');
  const found = root.querySelector('[data-meta-found]');
  const title = root.querySelector('[data-meta-title]');
  const status = root.querySelector('[data-meta-status]');
  const list = root.querySelector('[data-meta-list]');

  function pill({ text, sensitive }) {
    const item = document.createElement('li');
    if (sensitive) {
      item.className = 'is-sensitive';
      item.append(pinIcon());
    }
    item.append(text);
    return item;
  }

  return {
    render(strip, summary, count, locked = false) {
      detail.textContent = locked ? SAME_LOCKED_DETAIL : stripDetail(kind, strip);
      if (locked) {
        input.checked = true;
        input.disabled = true;
      }
      found.hidden = summary.state === 'none';
      title.textContent = foundTitle(kind, count);
      const line = foundStatus(summary);
      status.textContent = line;
      status.hidden = !line;
      list.replaceChildren(...foundPills(kind, summary).map(pill));
    }
  };
}
