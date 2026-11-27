/**
 * @fileoverview Unit tests for initials extraction, deterministic avatar
 * swatches, Data URL encoding, and upload validation guards in
 * src/lib/avatar-image.ts.
 */

import { describe, expect, it } from 'vitest';

import {
  blobToDataUrl,
  getAvatarSwatch,
  getFriendInitials,
  MAX_AVATAR_INPUT_BYTES,
  MAX_AVATAR_SIZE_PX,
  resizeAvatarImage,
} from '@/lib/avatar-image';

describe('getFriendInitials', () => {
  it('computes 1-2 uppercase initials from first name and optional tag', () => {
    expect(getFriendInitials('Maya', 'Design studio')).toBe('MD');
    expect(getFriendInitials('devon', null)).toBe('D');
    expect(getFriendInitials('  Priya ', '  College  ')).toBe('PC');
  });

  it('handles accented Unicode, punctuation, and empty inputs cleanly', () => {
    expect(getFriendInitials('élodie', 'café')).toBe('ÉC');
    expect(getFriendInitials('Alex', '---')).toBe('A');
    expect(getFriendInitials('   ', null)).toBe('?');
    expect(getFriendInitials('', '')).toBe('?');
  });

  it('preserves full Unicode emoji grapheme clusters, NFD accents, and caps expanding uppercase', () => {
    expect(getFriendInitials('🌟', null)).toBe('🌟');
    expect(getFriendInitials('Alex', '🏃')).toBe('A🏃');
    expect(getFriendInitials('🇮🇳', 'India')).toBe('🇮🇳I');
    expect(getFriendInitials('Alex', '🇮🇳')).toBe('A🇮🇳');
    expect(getFriendInitials('👨‍👩‍👧‍👦', 'Family')).toBe('👨‍👩‍👧‍👦F');
    expect(getFriendInitials('👩🏽‍💻', 'Work')).toBe('👩🏽‍💻W');
    expect(getFriendInitials('❤️', 'Love')).toBe('❤️L');
    expect(getFriendInitials('e\u0301lise', 'Cafe\u0301')).toBe('ÉC');
    expect(getFriendInitials('ßeta', 'Work')).toBe('SW');
  });
});

describe('getAvatarSwatch', () => {
  it('maps friend IDs deterministically to valid hex color pairs', () => {
    const first = getAvatarSwatch('friend-maya');
    const second = getAvatarSwatch('friend-maya');

    expect(first).toEqual(second);
    expect(first.background).toMatch(/^#[0-9A-F]{6}$/);
    expect(first.foreground).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('returns a fresh copy so callers cannot mutate the shared palette', () => {
    const swatch = getAvatarSwatch('friend-devon');
    const originalBg = swatch.background;
    swatch.background = '#000000';

    expect(getAvatarSwatch('friend-devon').background).toBe(originalBg);
  });
});

describe('blobToDataUrl', () => {
  it('encodes binary Blob data into a valid base64 Data URL', async () => {
    const blob = new Blob(['hello kith'], { type: 'image/webp' });
    const dataUrl = await blobToDataUrl(blob);

    expect(dataUrl).toBe('data:image/webp;base64,aGVsbG8ga2l0aA==');
  });
});

describe('resizeAvatarImage guards', () => {
  it('exports expected pixel and byte limits', () => {
    expect(MAX_AVATAR_SIZE_PX).toBe(256);
    expect(MAX_AVATAR_INPUT_BYTES).toBe(10 * 1024 * 1024);
  });

  it('rejects non-image MIME types with a friendly error message', async () => {
    const textFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    await expect(resizeAvatarImage(textFile)).rejects.toThrow(
      'Please choose an image file',
    );
  });

  it('rejects files larger than 10 MB before decoding', async () => {
    const oversized = new File([new Uint8Array(MAX_AVATAR_INPUT_BYTES + 1)], 'huge.png', {
      type: 'image/png',
    });

    await expect(resizeAvatarImage(oversized)).rejects.toThrow(
      'smaller than 10 MB',
    );
  });

  it('rejects cleanly when invoked outside a browser DOM environment', async () => {
    const validImage = new File([new Uint8Array([1, 2, 3])], 'avatar.png', {
      type: 'image/png',
    });

    await expect(resizeAvatarImage(validImage)).rejects.toThrow(
      'browser DOM environment',
    );
  });
});
