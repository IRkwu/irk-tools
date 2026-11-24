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

function dots(value) {
  const group = node('span', 'model-dots');
  for (let index = 1; index <= 3; index += 1) group.append(node('i', index <= value ? 'is-on' : ''));
  return group;
}

function meters(model) {
  const box = node('span', 'model-meters');
  box.setAttribute('aria-hidden', 'true');
  const speed = node('span', '', 'Velocidad ');
  speed.append(dots(model.speed));
  const accuracy = node('span', '', 'Precisión ');
  accuracy.append(dots(model.accuracy));
  box.append(speed, accuracy);
  return box;
}

function summary(model) {
  const copy = node('span', 'model-copy');
  const name = node('strong', '', model.name);
  if (model.tag) name.append(node('span', 'model-tag', model.tag));
  copy.append(name, node('small', '', model.description));
  return copy;
}

export function createModelPicker({ root, models, onChange }) {
  const input = root.querySelector('input[name="model"]');
  const button = root.querySelector('.model-picker-button');
  const list = root.querySelector('.model-picker-list');
  let active = 0;

  const current = () => models.find(model => model.id === input.value) ?? models[0];

  function renderButton() {
    const model = current();
    const chevron = node('span', 'model-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    button.replaceChildren(summary(model), meters(model), chevron);
    button.setAttribute('aria-label', `Modelo: ${model.name}. Velocidad ${model.speed} de 3, precisión ${model.accuracy} de 3`);
  }

  function renderList() {
    list.replaceChildren(...models.map((model, index) => {
      const option = node('li', `model-option${index === active ? ' is-active' : ''}`);
      option.id = `transcribe-model-${model.id}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(model.id === input.value));
      option.setAttribute('aria-label', `${model.name}. ${model.description} Velocidad ${model.speed} de 3, precisión ${model.accuracy} de 3`);
      option.dataset.model = model.id;
      const check = node('span', 'model-check', '✓');
      check.setAttribute('aria-hidden', 'true');
      option.append(check, summary(model), meters(model));
      return option;
    }));
    list.setAttribute('aria-activedescendant', `transcribe-model-${models[active].id}`);
  }

  function setOpen(open) {
    list.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (!open) return;
    active = Math.max(0, models.findIndex(model => model.id === input.value));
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
    const option = event.target.closest('[data-model]');
    if (option) choose(option.dataset.model);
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
      choose(models[active].id);
      return;
    }
    const next = pickerKeyTarget(event.key, active, models.length);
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
