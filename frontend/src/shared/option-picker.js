export function pickerKeyTarget(key, index, count) {
  if (key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return index;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

const capitalized = text => text.charAt(0).toUpperCase() + text.slice(1);

function dots(value) {
  const group = node('span', 'model-dots');
  for (let index = 1; index <= 3; index += 1) group.append(node('i', index <= value ? 'is-on' : ''));
  return group;
}

function meterBox(option, meters) {
  const box = node('span', 'model-meters');
  box.setAttribute('aria-hidden', 'true');
  for (const meter of meters) {
    const row = node('span', '', `${meter.label} `);
    row.append(dots(option[meter.key]));
    box.append(row);
  }
  return box;
}

function meterText(option, meters) {
  return meters.map(meter => `${meter.label.toLowerCase()} ${option[meter.key]} de 3`).join(', ');
}

function summary(option) {
  const copy = node('span', 'model-copy');
  const name = node('strong', '', option.name);
  if (option.tag) name.append(node('span', 'model-tag', option.tag));
  copy.append(name, node('small', '', option.description));
  return copy;
}

export function createOptionPicker({ root, options, inputName, idPrefix, meters, label, onChange }) {
  const input = root.querySelector(`input[name="${inputName}"]`);
  const button = root.querySelector('.model-picker-button');
  const list = root.querySelector('.model-picker-list');
  let active = 0;

  const current = () => options.find(option => option.id === input.value) ?? options[0];

  function renderButton() {
    const option = current();
    const chevron = node('span', 'model-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    button.replaceChildren(summary(option), meterBox(option, meters), chevron);
    button.setAttribute('aria-label', `${label}: ${option.name}. ${capitalized(meterText(option, meters))}`);
  }

  function renderList() {
    list.replaceChildren(...options.map((option, index) => {
      const item = node('li', `model-option${index === active ? ' is-active' : ''}`);
      item.id = `${idPrefix}-${option.id}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.id === input.value));
      item.setAttribute('aria-label', `${option.name}. ${option.description} ${capitalized(meterText(option, meters))}`);
      item.dataset.model = option.id;
      const check = node('span', 'model-check', '✓');
      check.setAttribute('aria-hidden', 'true');
      item.append(check, summary(option), meterBox(option, meters));
      return item;
    }));
    list.setAttribute('aria-activedescendant', `${idPrefix}-${options[active].id}`);
  }

  function setOpen(open) {
    list.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (!open) return;
    active = Math.max(0, options.findIndex(option => option.id === input.value));
    renderList();
    list.focus();
  }

  function choose(id) {
    const changed = input.value !== id;
    input.value = id;
    setOpen(false);
    renderButton();
    button.focus();
    if (!changed) return;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    onChange?.(id);
  }

  button.addEventListener('click', () => setOpen(list.hidden));
  list.addEventListener('click', event => {
    const item = event.target.closest('[data-model]');
    if (item) choose(item.dataset.model);
  });
  list.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      button.focus();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(options[active].id);
      return;
    }
    const next = pickerKeyTarget(event.key, active, options.length);
    if (next === active) return;
    event.preventDefault();
    active = next;
    renderList();
  });
  list.addEventListener('focusout', event => {
    if (!root.contains(event.relatedTarget)) setOpen(false);
  });
  document.addEventListener('pointerdown', event => {
    if (!list.hidden && !root.contains(event.target)) setOpen(false);
  });

  renderButton();
  return {
    current,
    close: () => setOpen(false),
    setDisabled(disabled) {
      if (disabled === button.disabled && list.hidden) return;
      if (disabled && !list.hidden) {
        const holdsFocus = list.contains(document.activeElement);
        setOpen(false);
        if (holdsFocus) button.focus();
      }
      button.disabled = disabled;
    }
  };
}
