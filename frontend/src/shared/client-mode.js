const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function isRemoteClient(hostname) {
  return !LOOPBACK_HOSTS.has(String(hostname).toLowerCase());
}
