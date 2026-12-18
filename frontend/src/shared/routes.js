export const TOOL_PATHS = {
  images: '/convertir/imagenes',
  convert_audio: '/convertir/audios',
  convert_video: '/convertir/videos',
  audio: '/extraer-audio',
  trim: '/recortar/videos',
  trim_audio: '/recortar/audios',
  compress: '/comprimir-video',
  speed: '/cambiar-velocidad/videos',
  speed_audio: '/cambiar-velocidad/audios',
  transcribe: '/transcribir'
};

export const VIEW_PATHS = { library: '/biblioteca', subtitles: '/subtitular-video', vocabulary: '/vocabulario' };

export const GROUP_PATHS = { '/convertir': 'convert', '/recortar': 'trim', '/cambiar-velocidad': 'speed' };

export function routeFor(view, tool) {
  return view === 'tools' ? TOOL_PATHS[tool] : VIEW_PATHS[view];
}

const keyOf = (paths, path) => Object.keys(paths).find(key => paths[key] === path);

export function parseRoute(pathname) {
  const path = String(pathname ?? '').replace(/\/+$/, '');
  const tool = keyOf(TOOL_PATHS, path);
  if (tool) return { view: 'tools', tool };
  const view = keyOf(VIEW_PATHS, path);
  if (view) return { view };
  if (GROUP_PATHS[path]) return { view: 'tools', group: GROUP_PATHS[path] };
  return null;
}
