const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

const LOCAL_UPLOAD_TOOLS = new Set(['trim_audio', 'transcribe', 'speed_audio']);

export function isRemoteClient(hostname) {
  return !LOOPBACK_HOSTS.has(String(hostname).toLowerCase());
}

export function uploadsOnAdd(tool, remote, remoteTools) {
  return remote ? remoteTools.has(tool) : LOCAL_UPLOAD_TOOLS.has(tool);
}
