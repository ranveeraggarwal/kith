/**
 * @fileoverview Unit tests for resolving friend ids when the service worker
 * serves the cached offline friend shell.
 */

import { describe, expect, it } from 'vitest';

import { OFFLINE_FRIEND_SHELL_ID, resolveFriendRouteId } from '@/lib/offline-friend-route';

describe('resolveFriendRouteId', () => {
  it('returns real route params unchanged', () => {
    expect(resolveFriendRouteId('maya', '/friends/maya')).toBe('maya');
  });

  it('reads the friend id from the pathname when the offline shell placeholder is reported', () => {
    expect(resolveFriendRouteId(OFFLINE_FRIEND_SHELL_ID, '/friends/sam')).toBe('sam');
    expect(resolveFriendRouteId(OFFLINE_FRIEND_SHELL_ID, '/friends/a%20b/extra')).toBe('a b');
  });

  it('returns an empty id for the placeholder route itself or unusable pathnames', () => {
    expect(resolveFriendRouteId(OFFLINE_FRIEND_SHELL_ID, `/friends/${OFFLINE_FRIEND_SHELL_ID}`)).toBe('');
    expect(resolveFriendRouteId(OFFLINE_FRIEND_SHELL_ID, '/')).toBe('');
    expect(resolveFriendRouteId(OFFLINE_FRIEND_SHELL_ID, null)).toBe('');
    expect(resolveFriendRouteId(OFFLINE_FRIEND_SHELL_ID, '/friends/%E0%A4%A')).toBe('');
  });
});
