import { fetchJob, pickLocalFile } from '../../shared/api.js';
import { DROP_BLOCKED_MESSAGE } from '../../shared/drop-settings.js';
import { el } from '../../shared/dom.js';
import { readSavedOptions, saveOptions } from '../../shared/remembered-options.js';
import { uploadMeta } from '../../shared/remote-texts.js';
import { createDialogs } from './dialogs.js';
import { createEditorView } from './editor-view.js';
import { untilAnswered } from './job-follow.js';
import { createJobMemory } from './job-memory.js';
import { createPrepareView } from './prepare-view.js';
import { locateText, mismatchText } from './project-texts.js';
import { createProjectsView } from './projects-view.js';
import { deleteProject, fetchFonts, fetchProject, fetchProjects, relocateProject, renameProject } from './subtitles-api.js';
import { createUploadSource, pickedSource } from './video-source.js';

const VIDEO_TYPES = '.mp4,.m4v,.mov,.mkv,.webm,.avi,video/*';

export function createSubtitlesView({ root, dialog, menu, remote, storage, optionsStorage, models, formatBytes, validateVideo, dropChoice }) {
  const memory = createJobMemory(storage);
  const dialogs = createDialogs({ dialog, menu });
  const fileInput = el('input', { class: 'visually-hidden', type: 'file', accept: VIDEO_TYPES, tabindex: -1, 'aria-label': 'Seleccionar un video' });
  const projects = createProjectsView({
    remote,
    canDrop: () => !picking,
    openMenu: dialogs.openMenu,
    onChoose: chooseVideo,
    onFiles: receiveFiles,
    onOpen: project => project.status === 'missing' ? locate(project, openProject) : openProject(project.id),
    onLocate: project => locate(project),
    onRename: rename,
    onDelete: remove,
    onRetry: refresh
  });
  let screen = null;
  let picking = false;
  let fonts = null;
  root.append(fileInput, projects.element);

  const message = error => error?.message || 'No se pudo completar la operación.';

  function closeScreen() {
    screen?.destroy();
    screen = null;
  }

  function openScreen(next) {
    closeScreen();
    screen = next;
    projects.element.hidden = true;
    root.append(next.element);
    next.mount?.();
    window.scrollTo(0, 0);
  }

  function showProjects(text = '') {
    closeScreen();
    projects.element.hidden = false;
    projects.setMessage(text);
    window.scrollTo(0, 0);
    return refresh();
  }

  async function refresh() {
    try {
      projects.setProjects(await fetchProjects());
    } catch (error) {
      projects.setLoadError(message(error));
    }
  }

  async function edit(project, jobId = null) {
    fonts ??= await fetchFonts();
    openScreen(createEditorView({
      project,
      fonts,
      memory,
      jobId,
      onBack: () => showProjects(),
      onLocate: () => locate(project, openProject),
      onReload: () => openProject(project.id)
    }));
  }

  async function openProject(id) {
    projects.setMessage('');
    try {
      const remembered = memory.read();
      const project = await fetchProject(id);
      if (project.status === 'missing') {
        await locate(project, openProject);
        return;
      }
      await edit(project, remembered?.project === id ? remembered.job : null);
    } catch (error) {
      await showProjects(message(error));
    }
  }

  function prepare(source, jobId = null) {
    openScreen(createPrepareView({
      source,
      models,
      formatBytes,
      memory,
      jobId,
      saved: readSavedOptions(optionsStorage, 'subtitles'),
      onOptions: values => saveOptions(optionsStorage, 'subtitles', values),
      onChange: text => showProjects(text),
      onCreated: project => edit(project).catch(error => showProjects(message(error)))
    }));
  }

  function prepareUpload(file) {
    const source = createUploadSource(file, { onChange: () => screen?.showSource?.() });
    source.url = URL.createObjectURL(file);
    prepare(source);
    source.start();
  }

  function askFile() {
    return new Promise(resolve => {
      const finish = () => {
        fileInput.removeEventListener('change', finish);
        fileInput.removeEventListener('cancel', finish);
        resolve(fileInput.files[0] ?? null);
        fileInput.value = '';
      };
      fileInput.addEventListener('change', finish);
      fileInput.addEventListener('cancel', finish);
      fileInput.click();
    });
  }

  async function pickNative() {
    picking = true;
    projects.setPicking(true);
    try {
      const picked = await pickLocalFile('subtitles');
      return picked.cancelled ? null : pickedSource(picked);
    } finally {
      picking = false;
      projects.setPicking(false);
    }
  }

  async function chooseVideo() {
    projects.setMessage('');
    try {
      if (remote) {
        const file = await askFile();
        if (file) await receiveFiles([file]);
        return;
      }
      const source = await pickNative();
      if (source) prepare(source);
    } catch (error) {
      projects.setMessage(message(error));
    }
  }

  async function receiveFiles(files) {
    projects.setMessage('');
    if (!files.length) return;
    const problem = files.length > 1 ? 'Agrega un solo video a la vez.' : validateVideo(files[0]);
    if (problem) {
      projects.setMessage(problem);
      return;
    }
    const choice = await dropChoice('subtitles', files);
    if (choice === 'blocked') {
      projects.flashBlocked();
      projects.setMessage(DROP_BLOCKED_MESSAGE);
    } else if (choice === 'pick') {
      await chooseVideo();
    } else if (choice === 'accept') {
      prepareUpload(files[0]);
    }
  }

  async function uploadReplacement() {
    const file = await askFile();
    if (!file) return null;
    const problem = validateVideo(file);
    if (problem) throw new Error(problem);
    let progress = null;
    const source = createUploadSource(file, { onChange: item => item.upload && progress?.setLead(uploadMeta(item.upload, formatBytes)) });
    progress = dialogs.show({ title: 'Subiendo el video', lead: 'Preparando la subida.' });
    const uploaded = source.start();
    const token = await Promise.race([uploaded, progress.closed]);
    if (token) progress.close();
    else source.release();
    if (dialog.open) progress.close();
    if (source.error) throw new Error(source.error);
    return token ? source : null;
  }

  async function locate(project, onDone = null) {
    if (screen?.save) {
      try {
        await screen.save();
      } catch {
        return;
      }
    }
    const accepted = await dialogs.ask({
      title: project.status === 'missing' ? 'No se encontró el video' : 'Buscar video',
      lead: locateText(project, remote),
      action: 'Buscar video'
    });
    if (!accepted) return;
    let source = null;
    try {
      source = remote ? await uploadReplacement() : await pickNative();
      if (!source) return;
      const found = await relocateProject(project.id, source.token);
      if (found.needs_confirmation) {
        const confirmed = await dialogs.ask({ title: 'El video dura distinto', lead: mismatchText(found.duration, project.duration), action: 'Usar igual' });
        if (!confirmed) {
          source.release();
          return;
        }
        await relocateProject(project.id, source.token, true);
      }
      if (onDone) await onDone(project.id);
      else await showProjects();
    } catch (error) {
      source?.release();
      await showProjects(message(error));
    }
  }

  async function rename(project) {
    const name = await dialogs.ask({
      title: 'Renombrar proyecto',
      lead: 'El archivo del video no cambia de nombre.',
      action: 'Guardar',
      input: { label: 'Nombre del proyecto', value: project.name, maxlength: 80 }
    });
    if (!name || name === project.name) return;
    await renameProject(project.id, name).then(() => showProjects(), error => showProjects(message(error)));
  }

  async function remove(project) {
    const accepted = await dialogs.ask({
      title: `¿Eliminar «${project.name}»?`,
      lead: project.copied
        ? 'Se borrarán sus subtítulos, su estilo y la copia del video. No se puede deshacer.'
        : 'Se borrarán sus subtítulos y su estilo. El video original no se toca. No se puede deshacer.',
      action: 'Eliminar',
      danger: true
    });
    if (!accepted) return;
    await deleteProject(project.id).then(() => showProjects(), error => showProjects(message(error)));
  }

  return {
    show() {
      if (screen) screen.recheck?.();
      else refresh();
    },
    hide() {
      screen?.pause();
      screen?.save?.().catch(() => {});
    },
    async resume() {
      const remembered = memory.read();
      if (!remembered) return false;
      let job = null;
      try {
        job = await untilAnswered(() => fetchJob(remembered.job));
      } catch (error) {
        if (error?.status === 404) memory.clear(remembered.job);
        return false;
      }
      if (job.status === 'failed') {
        memory.clear(remembered.job);
        return false;
      }
      if (screen || picking) return false;
      if (remembered.project) await openProject(remembered.project);
      else prepare(null, remembered.job);
      return true;
    }
  };
}
