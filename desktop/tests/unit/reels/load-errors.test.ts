import { expect, it } from 'vitest';
import { loadFailure } from '../../../src/main/reels/load-errors';

it('network-level failures mean offline: no try is counted', () => {
  for (const code of ['ERR_INTERNET_DISCONNECTED', 'ERR_NAME_NOT_RESOLVED', 'ERR_NAME_RESOLUTION_FAILED', 'ERR_CONNECTION_REFUSED',
    'ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'ERR_NETWORK_CHANGED',
    'ERR_ADDRESS_UNREACHABLE', 'ERR_PROXY_CONNECTION_FAILED', 'timeout'])
    expect(loadFailure(code)).toBe('offline');
});

it('anything else is a try that counts', () => {
  expect(loadFailure('ERR_ABORTED')).toBe('retry');
  expect(loadFailure('ERR_BLOCKED_BY_RESPONSE')).toBe('retry');
  expect(loadFailure(undefined)).toBe('retry');
});
