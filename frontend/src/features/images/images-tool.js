import { createOptionPicker } from '../../shared/option-picker.js';
import { metadataSuffix } from '../../shared/metadata-texts.js';
import { SAME_ACTION, SAME_FORMAT, sameBadge, sameOutput } from '../../shared/same-format.js';
import { IMAGE_FORMATS, estimateImageBytes, formatBytes, imageOutputName } from './images.js';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function extension(name) {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toUpperCase() : '';
}

function kindsLabel(entries) {
  const kinds = [...new Set(entries.map(entry => {
    const kind = extension(entry.file.name);
    return kind === 'WEBP' ? 'WebP' : kind === 'JPEG' ? 'JPG' : kind;
  }))];
  if (kinds.length < 2) return kinds[0] ?? '';
  return `${kinds.slice(0, -1).join(', ')} y ${kinds.at(-1)}`;
}

function outputSize(entry, options) {
  if (options.size_mode !== 'scale') return [entry.width, entry.height];
  return [Math.max(1, Math.round(entry.width * options.scale / 100)), Math.max(1, Math.round(entry.height * options.scale / 100))];
}

export function createImagesTool({ form }) {
  const list = form.querySelector('#images-list');
  const count = form.querySelector('#images-count');
  const weight = form.querySelector('#images-weight');
  const badge = form.querySelector('[data-image-badge]');
  const outputName = form.querySelector('[data-image-output-name]');
  const outputDetail = form.querySelector('[data-image-output-detail]');
  const dimsLabel = form.querySelector('[data-image-stat-label]');
  const dims = form.querySelector('[data-image-stat="dims"]');
  const size = form.querySelector('[data-image-stat="size"]');
  const batch = form.querySelector('[data-image-stat="batch"]');
  const picker = createOptionPicker({
    root: form.querySelector('#image-format-picker'),
    options: [SAME_FORMAT, ...IMAGE_FORMATS],
    inputName: 'format',
    idPrefix: 'image-format',
    meters: [{ key: 'light', label: 'Liviano' }, { key: 'fidelity', label: 'Fidelidad' }],
    label: 'Formato de salida'
  });
  let selected = null;
  let entries = [];
  let options = null;

  form.querySelectorAll('[data-scale-preset]').forEach(button => {
    button.addEventListener('click', () => {
      form.elements.scale.value = button.dataset.scalePreset;
      form.elements.scale.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });

  list.addEventListener('click', event => {
    const hit = event.target.closest('[data-select-image]');
    if (!hit) return;
    const entry = entries[Number(hit.dataset.selectImage)];
    selected = selected === entry ? null : entry;
    list.querySelectorAll('[data-select-image]').forEach(button => {
      button.setAttribute('aria-pressed', String(entries[Number(button.dataset.selectImage)] === selected));
    });
    if (options) renderSummary(entries, options);
  });

  function tile(entry, index) {
    const item = node('li', 'image-tile');
    const hit = node('button', 'image-tile-hit');
    hit.type = 'button';
    hit.dataset.selectImage = String(index);
    hit.setAttribute('aria-pressed', String(entry === selected));
    hit.setAttribute('aria-label', `Ver dimensiones de ${entry.file.name}`);
    const thumb = node('span', 'image-tile-thumb');
    if (entry.url) {
      const image = node('img');
      image.src = entry.url;
      image.alt = '';
      thumb.append(image);
    }
    const copy = node('span', 'image-tile-copy');
    const name = node('strong', '', entry.file.name);
    name.title = entry.file.name;
    const meta = [formatBytes(entry.file.size)];
    if (entry.width && entry.height) meta.unshift(`${entry.width} × ${entry.height}`);
    copy.append(name, node('small', '', meta.join(' · ')));
    hit.append(thumb, copy);
    const chip = node('span', 'image-tile-chip', extension(entry.file.name));
    chip.setAttribute('aria-hidden', 'true');
    const remove = node('button', 'remove-file');
    remove.type = 'button';
    remove.dataset.removeFile = 'images';
    remove.dataset.entryIndex = String(index);
    remove.setAttribute('aria-label', `Quitar ${entry.file.name}`);
    const icon = node('span', 'remove-file-icon', '×');
    icon.setAttribute('aria-hidden', 'true');
    remove.append(icon);
    item.append(hit, chip, remove);
    return item;
  }

  function renderFiles(nextEntries) {
    entries = nextEntries;
    if (!entries.includes(selected)) selected = null;
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const focusSelector = focused?.dataset.selectImage !== undefined
      ? `[data-select-image="${focused.dataset.selectImage}"]`
      : focused?.dataset.entryIndex !== undefined ? `[data-entry-index="${focused.dataset.entryIndex}"]` : null;
    list.replaceChildren(...entries.map(tile));
    if (focusSelector) list.querySelector(focusSelector)?.focus();
    const total = entries.reduce((sum, entry) => sum + entry.file.size, 0);
    count.textContent = `${entries.length} ${entries.length === 1 ? 'imagen' : 'imágenes'}`;
    weight.textContent = entries.length ? `${formatBytes(total)} · ${kindsLabel(entries)}` : '';
  }

  function renderSummary(nextEntries, nextOptions) {
    entries = nextEntries;
    options = nextOptions;
    const format = IMAGE_FORMATS.find(item => item.id === options.format) ?? IMAGE_FORMATS[0];
    const files = entries.map(entry => entry.file);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (options.format === 'same') {
      const names = files.map(file => file.name);
      const output = sameOutput('image', names);
      badge.textContent = sameBadge(names);
      outputName.textContent = output.name;
      outputDetail.textContent = output.detail;
    } else {
      badge.textContent = format.name.toUpperCase();
      outputName.textContent = imageOutputName(files, format.id);
      const parts = [entries.length ? `${entries.length} ${entries.length === 1 ? 'imagen' : 'imágenes'} en ${format.name}` : 'Una imagen o un ZIP con el lote'];
      if (format.id !== 'png') parts.push(`Calidad ${options.quality} %`);
      parts.push(options.size_mode === 'scale' ? `Escala ${options.scale} %` : 'Tamaño original');
      parts.push(metadataSuffix(options.strip_metadata !== false));
      outputDetail.textContent = parts.join(' · ');
    }
    const measured = entries.filter(entry => entry.width && entry.height);
    const showsSelected = Boolean(selected && selected.width);
    const reference = showsSelected ? selected : measured.reduce((best, entry) => !best || entry.width * entry.height > best.width * best.height ? entry : best, null);
    dimsLabel.textContent = showsSelected ? 'Dimensiones' : 'Dimensión máx.';
    if (reference) {
      const [width, height] = outputSize(reference, options);
      dims.textContent = `${width} × ${height}`;
      dims.title = `${reference.file.name}: ${reference.width} × ${reference.height}${options.size_mode === 'scale' ? ` → ${width} × ${height}` : ''}`;
    } else {
      dims.textContent = '—';
      dims.removeAttribute('title');
    }
    size.textContent = entries.length ? `≈ ${formatBytes(estimateImageBytes(files, options))}` : '—';
    batch.textContent = entries.length ? `${entries.length} · ${formatBytes(total)}` : '—';
  }

  return {
    renderFiles,
    renderSummary,
    actionLabel: (count, same = false) => (same ? SAME_ACTION : count === 1 ? 'Convertir imagen' : 'Convertir imágenes'),
    setDisabled(disabled) {
      picker.setDisabled(disabled);
      list.querySelectorAll('[data-select-image]').forEach(button => { button.disabled = disabled; });
      form.querySelectorAll('[data-scale-preset]').forEach(button => { button.disabled = disabled; });
    }
  };
}
