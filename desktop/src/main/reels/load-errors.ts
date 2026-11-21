// Chromium net errors that say nothing about the post itself: the network (or the way to Instagram) is down.
// Windows reports "online" whenever an adapter is up, so these, not net.isOnline(), decide what offline means.
const NETWORK = new Set([
  'ERR_INTERNET_DISCONNECTED',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_NAME_RESOLUTION_FAILED',
  'ERR_CONNECTION_REFUSED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_TIMED_OUT',
  'ERR_TIMED_OUT',
  'ERR_NETWORK_CHANGED',
  'ERR_ADDRESS_UNREACHABLE',
  'ERR_PROXY_CONNECTION_FAILED',
  'timeout', // our own load timeout
]);

/** A failed page or poster load: 'offline' waits without counting a try; 'retry' counts one. */
export function loadFailure(code: string | undefined): 'offline' | 'retry' {
  return code !== undefined && NETWORK.has(code) ? 'offline' : 'retry';
}
