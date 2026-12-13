import { requestJSON } from '../../shared/api.js';

const CONFLICT_MESSAGE = 'Este proyecto cambió en otra ventana.';
const MISSING_VIDEO_MESSAGE = 'No se encontró el video.';
const CHANGED_VIDEO_START = 'El video cambió';

const ROOT = '/api/subtitles';
const projectUrl = (id, path = '') => `${ROOT}/projects/${encodeURIComponent(id)}${path}`;
const send = (url, method, body) => requestJSON(url, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

export const isConflict = error => error?.status === 409 && error.message === CONFLICT_MESSAGE;
export const needsVideo = error => (error?.status === 404 && error.message === MISSING_VIDEO_MESSAGE) || (error?.status === 409 && error.message.startsWith(CHANGED_VIDEO_START));

export const videoUrl = (id, revision) => projectUrl(id, `/video?v=${revision}`);
export const thumbnailUrl = id => projectUrl(id, '/thumbnail');
export const fontUrl = id => `${ROOT}/fonts/${encodeURIComponent(id)}`;

export const fetchProjects = async () => (await requestJSON(`${ROOT}/projects`, { method: 'GET' })).projects;
export const fetchFonts = async () => (await requestJSON(`${ROOT}/fonts`, { method: 'GET' })).fonts;
export const fetchProject = id => requestJSON(projectUrl(id), { method: 'GET' });
export const fetchProjectByJob = id => requestJSON(`${ROOT}/projects/by-job/${encodeURIComponent(id)}`, { method: 'GET' });
export const createProject = payload => send(`${ROOT}/projects`, 'POST', payload);
export const saveProject = (id, payload) => send(projectUrl(id), 'PUT', payload);
export const renameProject = (id, name) => send(projectUrl(id), 'PATCH', { name });
export const deleteProject = id => requestJSON(projectUrl(id), { method: 'DELETE' });
export const relocateProject = (id, token, acceptDuration = false) => send(projectUrl(id, '/relocate'), 'POST', { token, accept_duration: acceptDuration });
export const exportProject = (id, revision, lineBreaks) => send(projectUrl(id, '/export'), 'POST', { revision, line_breaks: lineBreaks });
