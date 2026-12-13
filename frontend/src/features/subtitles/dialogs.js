import { el } from '../../shared/dom.js';

export function createDialogs({ dialog, menu }) {
  function show({ title, lead, action = null, danger = false, input = null }) {
    const text = el('p', { class: 'dialog-lead', id: 'subtitles-dialog-lead' }, lead);
    const field = input && el('input', { type: 'text', class: 'sub-dialog-input', value: input.value, maxlength: input.maxlength, 'aria-label': input.label, autofocus: true });
    const cancel = el('button', { class: 'secondary-button', type: 'button', autofocus: !input }, 'Cancelar');
    const accept = action && el('button', { class: danger ? 'danger-button' : 'primary-button', value: 'accept' }, action);
    cancel.addEventListener('click', () => dialog.close('cancel'));
    dialog.replaceChildren(el('form', { class: 'dialog-inner', method: 'dialog' },
      el('h2', { id: 'subtitles-dialog-title' }, title), text, field, el('div', { class: 'dialog-actions' }, cancel, accept)));
    dialog.returnValue = '';
    dialog.showModal();
    field?.select();
    const closed = new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'accept' ? (field ? field.value.trim() : true) : null), { once: true });
    });
    return { closed, setLead: value => { text.textContent = value; }, close: () => dialog.close('done') };
  }

  return {
    show,
    ask: options => show(options).closed,
    openMenu(items, x, y) {
      if (menu.matches(':popover-open')) menu.hidePopover();
      menu.replaceChildren(...items.map(({ label, danger, run }) => {
        const button = el('button', { class: `library-menu-item${danger ? ' is-danger' : ''}`, type: 'button', role: 'menuitem' }, label);
        button.addEventListener('click', () => {
          menu.hidePopover();
          run();
        });
        return button;
      }));
      menu.showPopover();
      menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
      menu.querySelector('button').focus();
    }
  };
}
