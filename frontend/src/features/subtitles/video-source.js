import { createUpload, deleteUpload, fetchUploadStatus, localPreviewUrl, sendUploadChunk } from '../../shared/api.js';
import { uploadInChunks } from '../../shared/chunked-upload.js';

const TOOL = 'subtitles';
const UPLOAD_API = { createUpload, sendUploadChunk, fetchUploadStatus, deleteUpload };

export function pickedSource({ token, name, size }) {
  return { name, size, token, url: localPreviewUrl(TOOL, token), upload: null, release() {} };
}

export function createUploadSource(file, { onChange, api = UPLOAD_API }) {
  let controller = null;
  let resume = null;

  const source = {
    name: file.name,
    size: file.size,
    token: null,
    url: null,
    upload: null,
    error: '',
    async start() {
      controller = new AbortController();
      const { signal } = controller;
      source.error = '';
      source.upload = { state: 'uploading', received: 0, size: file.size };
      onChange(source);
      try {
        source.token = await uploadInChunks({
          file,
          tool: TOOL,
          api,
          resume,
          signal,
          onToken: info => { resume = info; },
          onProgress: received => {
            if (signal.aborted) return;
            source.upload.received = received;
            onChange(source);
          }
        });
        source.upload = null;
      } catch (error) {
        if (error?.name === 'AbortError') return null;
        if (error?.status === 404) resume = null;
        source.upload.state = 'failed';
        source.error = error?.message || 'No se pudo subir el archivo.';
      }
      if (!signal.aborted) onChange(source);
      return source.token;
    },
    release() {
      controller?.abort();
      if (source.url) URL.revokeObjectURL(source.url);
      if (resume) api.deleteUpload(resume.token).catch(() => {});
    }
  };
  return source;
}
