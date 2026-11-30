import { heavyFileText } from './drop-settings.js';

const CHOICES = new Set(['pick', 'continue']);

export function createHeavyFileDialog(dialog) {
  const dontAsk = dialog.querySelector('#heavy-file-dont-ask');

  function ask({ kind, sizeLabel }) {
    const text = heavyFileText({ kind, sizeLabel });
    dialog.querySelector('#heavy-file-title').textContent = text.title;
    dialog.querySelector('#heavy-file-upload').textContent = text.upload;
    dontAsk.checked = false;
    dialog.returnValue = '';
    return new Promise(resolve => {
      dialog.showModal();
      dialog.addEventListener('close', () => {
        const choice = CHOICES.has(dialog.returnValue) ? dialog.returnValue : 'cancel';
        resolve({ choice, dontAsk: choice !== 'cancel' && dontAsk.checked });
      }, { once: true });
    });
  }

  return { ask };
}
