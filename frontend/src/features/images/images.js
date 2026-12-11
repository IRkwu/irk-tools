import { sameNote } from '../../shared/same-format.js';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export const IMAGE_FORMATS = [
  { id: 'png', name: 'PNG', description: 'Sin pérdida · Transparencia', light: 1, fidelity: 3 },
  { id: 'webp', name: 'WebP', description: 'Liviano · Transparencia', light: 3, fidelity: 2 },
  { id: 'jpg', name: 'JPG', description: 'Compatible · Sin transparencia', light: 2, fidelity: 2 }
];

const FORMAT_FACTORS = { png: 0.95, webp: 0.34, jpg: 0.5 };

export function estimateImageBytes(files, options) {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (options.format === 'same') return total;
  const quality = options.format === 'png' ? 1 : 0.35 + (options.quality / 100) * 0.9;
  const scale = options.size_mode === 'scale' ? (options.scale / 100) ** 2 : 1;
  return total * FORMAT_FACTORS[options.format] * quality * scale;
}

export function imageOutputName(files, format) {
  if (files.length === 0) return 'Imágenes convertidas';
  if (files.length > 1) return 'imagenes.zip';
  const name = files[0].name;
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.${format}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Tamaño desconocido';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 }).format(value)} ${units[unit]}`;
}

export function validateImageFiles(files, existingCount = 0, existingBytes = 0) {
  const accepted = [];
  const errors = [];
  for (const file of files) {
    const dot = file.name.lastIndexOf('.');
    const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    if (!IMAGE_EXTENSIONS.has(extension)) {
      errors.push(`${file.name}: usa un archivo PNG, JPG o WebP.`);
    } else if (file.size > 25 * 1024 * 1024) {
      errors.push(`${file.name}: supera el límite de 25 MB.`);
    } else {
      accepted.push(file);
    }
  }
  if (existingCount + accepted.length > 50) {
    errors.push('Puedes seleccionar hasta 50 imágenes.');
    accepted.splice(Math.max(0, 50 - existingCount));
  }
  const totalBytes = accepted.reduce((sum, file) => sum + file.size, existingBytes);
  if (totalBytes > 250 * 1024 * 1024) {
    errors.push('El lote supera el límite de 250 MB.');
    accepted.length = 0;
  }
  return { accepted, errors };
}

export function collectImageOptions(form) {
  const format = form.elements.format.value;
  const same = format === 'same';
  const sizeMode = !same && form.elements.resize.checked ? 'scale' : 'original';
  const quality = Number(form.elements.quality.value);
  const scale = Number(form.elements.scale.value);
  const options = {
    format,
    quality,
    size_mode: sizeMode,
    scale,
    strip_metadata: same || (form.elements.strip_metadata?.checked ?? true)
  };
  if (!Number.isInteger(options.quality) || options.quality < 10 || options.quality > 100) {
    throw new Error('La calidad debe ser un entero entre 10 % y 100 %.');
  }
  if (sizeMode === 'scale' && (!Number.isInteger(options.scale) || options.scale < 10 || options.scale > 200)) {
    throw new Error('La escala debe ser un entero entre 10 % y 200 %.');
  }
  return options;
}

export function updateImageOptionVisibility(form) {
  const format = form.elements.format.value;
  const sizeMode = form.elements.resize.checked ? 'scale' : 'original';
  const quality = form.elements.quality;
  const scale = form.elements.scale;
  const qualityOutput = form.querySelector('#image-quality-output');
  const scaleOutput = form.querySelector('#image-scale-output');
  qualityOutput.value = `${quality.value} %`;
  scaleOutput.value = scale.value;
  quality.setAttribute('aria-valuetext', `${quality.value} %`);
  scale.setAttribute('aria-valuetext', `${scale.value} %`);
  const same = format === 'same';
  form.querySelector('#quality-group').hidden = same || format === 'png';
  form.querySelector('#image-resize-card').hidden = same;
  form.querySelector('#scale-fields').hidden = same || sizeMode !== 'scale';
  const note = form.querySelector('#image-same-note');
  const [strong, rest] = sameNote('image');
  note.hidden = !same;
  note.querySelector('[data-same-strong]').textContent = strong;
  note.querySelector('[data-same-rest]').textContent = rest;
  form.querySelector('#image-resize-detail').textContent = sizeMode === 'scale'
    ? `Escala ${scale.value} % · conserva la proporción`
    : 'Conserva el tamaño original';
  form.querySelectorAll('[data-scale-preset]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.scalePreset === scale.value));
  });
}
