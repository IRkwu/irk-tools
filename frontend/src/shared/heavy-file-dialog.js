import { heavyFileText } from './drop-settings.js';

const CHOICES = new Set(['pick', 'continue']);

export function createHeavyFileDialog(dialog) {
  const dontAsk = dialog.querySelector('#heavy-file-dont-ask');
  const lead = dialog.querySelector('#heavy-file-lead');
  const uploadTitle = dialog.querySelector('#heavy-file-upload').previousElementSibling;
  const continueButton = dialog.querySelector('[value="continue"]');
  const pickButton = dialog.querySelector('[value="pick"]');
  const pickRow = dialog.querySelector('.compare-list .is-recommended');
  const local = { lead: lead.textContent, uploadTitle: uploadTitle.textContent, continueText: continueButton.textContent, continueClass: continueButton.className };

  function ask({ kind, sizeLabel, remote = false }) {
    const text = heavyFileText({ kind, sizeLabel, remote });
    dialog.querySelector('#heavy-file-title').textContent = text.title;
    dialog.querySelector('#heavy-file-upload').textContent = text.upload;
    lead.textContent = remote ? text.lead : local.lead;
    uploadTitle.textContent = remote ? 'Al subirlo' : local.uploadTitle;
    continueButton.textContent = remote ? 'Subir' : local.continueText;
    continueButton.className = remote ? 'primary-button' : local.continueClass;
    continueButton.autofocus = remote;
    pickButton.hidden = remote;
    pickRow.hidden = remote;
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
