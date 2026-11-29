/**
 * @fileoverview Unit tests for friend stats calculation, directory sorting,
 * search filtering with note snippets, and chronological note ordering.
 */

import { describe, expect, it } from 'vitest';

import {
  computeFriendsWithStats,
  computeFriendStats,
  filterFriends,
  findSearchMatchBounds,
  normalizeSearchText,
  sortFriends,
  sortNotesChronologically,
} from '@/lib/friends-logic';
import type { Friend, Note } from '@/lib/types';

function makeFriend(overrides: Partial<Friend> & { id: string; firstName: string }): Friend {
  return {
    userId: 'user-1',
    lastNameOrTag: null,
    avatarUrl: null,
    pinnedContext: '',
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeNote(
  overrides: Partial<Note> & { id: string; friendId: string; noteDate: string },
): Note {
  return {
    userId: 'user-1',
    contentHtml: '<p>Catch-up note</p>',
    contentText: 'Catch-up note',
    isMeetup: true,
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
    ...overrides,
  };
}

describe('computeFriendStats and computeFriendsWithStats', () => {
  it('excludes isMeetup=false notes from lastMetDate while counting all notes', () => {
    const priya = makeFriend({ id: 'priya-college', firstName: 'Priya', lastNameOrTag: 'College' });
    const notes: Note[] = [
      makeNote({ id: 'n1', friendId: 'priya-college', noteDate: '2026-11-04', isMeetup: true }),
      makeNote({
        id: 'n2',
        friendId: 'priya-college',
        noteDate: '2026-11-26',
        isMeetup: false,
        contentText: 'Gift idea: ceramic pour-over dripper',
      }),
      makeNote({ id: 'n3', friendId: 'other-friend', noteDate: '2026-11-27', isMeetup: true }),
    ];

    const stats = computeFriendStats(priya, notes, '2026-11-27');

    expect(stats.noteCount).toBe(2);
    expect(stats.lastMetDate).toBe('2026-11-04');
    expect(stats.daysSinceMet).toBe(23);
    expect(stats.matchedSnippet).toBeNull();
  });

  it('returns null meetup fields when a friend only has non-meetup notes', () => {
    const alex = makeFriend({ id: 'alex', firstName: 'Alex' });
    const notes: Note[] = [
      makeNote({ id: 'n1', friendId: 'alex', noteDate: '2026-11-20', isMeetup: false }),
    ];

    const [stats] = computeFriendsWithStats([alex], notes, '2026-11-27');

    expect(stats.noteCount).toBe(1);
    expect(stats.lastMetDate).toBeNull();
    expect(stats.daysSinceMet).toBeNull();
  });
});

describe('sortFriends', () => {
  const friends: Friend[] = [
    makeFriend({ id: 'maya', firstName: 'Maya', createdAt: '2026-09-01T00:00:00.000Z' }),
    makeFriend({ id: 'devon', firstName: 'Devon', createdAt: '2026-09-02T00:00:00.000Z' }),
    makeFriend({ id: 'ben', firstName: 'Ben', createdAt: '2026-09-03T00:00:00.000Z' }),
    makeFriend({ id: 'zoe', firstName: 'Zoe', createdAt: '2026-11-20T00:00:00.000Z' }),
    makeFriend({ id: 'alex', firstName: 'Alex', createdAt: '2026-11-10T00:00:00.000Z' }),
  ];

  const notes: Note[] = [
    // Maya: met 2026-11-27, 2 notes
    makeNote({ id: 'm1', friendId: 'maya', noteDate: '2026-11-27' }),
    makeNote({ id: 'm2', friendId: 'maya', noteDate: '2026-10-01' }),
    // Devon: met 2026-11-22, 3 notes
    makeNote({ id: 'd1', friendId: 'devon', noteDate: '2026-11-22' }),
    makeNote({ id: 'd2', friendId: 'devon', noteDate: '2026-10-15' }),
    makeNote({ id: 'd3', friendId: 'devon', noteDate: '2026-09-15' }),
    // Ben: met 2026-11-22 (tie with Devon), 2 notes
    makeNote({ id: 'b1', friendId: 'ben', noteDate: '2026-11-22' }),
    makeNote({ id: 'b2', friendId: 'ben', noteDate: '2026-08-01' }),
    // Zoe & Alex: never met (Zoe created newer than Alex)
  ];

  const enriched = computeFriendsWithStats(friends, notes, '2026-11-27');

  it('sorts by recent with non-null lastMetDate DESC, then null by createdAt DESC, tie-broken by firstName ASC', () => {
    const ordered = sortFriends(enriched, 'recent');
    expect(ordered.map((friend) => friend.id)).toEqual(['maya', 'ben', 'devon', 'zoe', 'alex']);
    // Input must remain unmutated.
    expect(enriched[0].id).toBe('maya');
  });

  it('sorts by oldest with non-null lastMetDate ASC first, then null by createdAt DESC', () => {
    const ordered = sortFriends(enriched, 'oldest');
    expect(ordered.map((friend) => friend.id)).toEqual(['ben', 'devon', 'maya', 'zoe', 'alex']);
  });

  it('sorts by notes DESC, tie-broken by lastMetDate DESC then firstName ASC', () => {
    const ordered = sortFriends(enriched, 'notes');
    expect(ordered.map((friend) => friend.id)).toEqual(['devon', 'maya', 'ben', 'alex', 'zoe']);
  });
});

describe('filterFriends', () => {
  const friends: Friend[] = [
    makeFriend({
      id: 'maya',
      firstName: 'Maya',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Partner: Sam · Peanut allergy',
    }),
    makeFriend({
      id: 'devon',
      firstName: 'Devon',
      lastNameOrTag: 'Running club',
      pinnedContext: 'Training for Chicago Marathon',
    }),
  ];

  const notes: Note[] = [
    makeNote({
      id: 'd-old',
      friendId: 'devon',
      noteDate: '2026-10-01',
      contentText: 'Mentioned loving cortados after long Saturday runs.',
    }),
    makeNote({
      id: 'd-new',
      friendId: 'devon',
      noteDate: '2026-11-20',
      contentText:
        'Met after a chilly 10-mile track session and grabbed oat cortados at the corner bakery near Lincoln Park before heading home.',
    }),
  ];

  const enriched = computeFriendsWithStats(friends, notes, '2026-11-27');

  it('returns all friends with null snippets when query is empty or whitespace', () => {
    const withStaleSnippet = enriched.map((friend) => ({
      ...friend,
      matchedSnippet: 'stale',
      matchedSnippetSource: 'note' as const,
    }));

    const result = filterFriends(withStaleSnippet, notes, '   ');
    expect(result).toHaveLength(2);
    expect(result.every((friend) => friend.matchedSnippet === null)).toBe(true);
  });

  it('matches firstName, lastNameOrTag without snippet and pinnedContext with Pinned: snippet', () => {
    expect(filterFriends(enriched, notes, 'design')[0].id).toBe('maya');
    expect(filterFriends(enriched, notes, 'design')[0].matchedSnippet).toBeNull();

    expect(filterFriends(enriched, notes, 'PEANUT')[0].id).toBe('maya');
    expect(filterFriends(enriched, notes, 'PEANUT')[0].matchedSnippet).toBe(
      'Pinned: Partner: Sam · Peanut allergy',
    );
    expect(filterFriends(enriched, notes, 'PEANUT')[0].matchedSnippetSource).toBe('pinned');
  });

  it('matches inside note contentText and produces a clean single-line snippet from the newest matching note', () => {
    const results = filterFriends(enriched, notes, 'cortados');

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('devon');
    expect(results[0].matchedSnippet).not.toBeNull();
    expect(results[0].matchedSnippet).toContain('cortados');
    expect(results[0].matchedSnippet).toContain('bakery');
    expect(results[0].matchedSnippet).not.toContain('\n');
  });

  it('normalizes multi-space queries and matches combined firstName + lastNameOrTag', () => {
    const combined = filterFriends(enriched, notes, 'Maya   Design');
    expect(combined).toHaveLength(1);
    expect(combined[0].id).toBe('maya');
    expect(combined[0].matchedSnippet).toBeNull();

    const spacedNote = filterFriends(enriched, notes, 'oat   cortados');
    expect(spacedNote).toHaveLength(1);
    expect(spacedNote[0].id).toBe('devon');
    expect(spacedNote[0].matchedSnippet).toContain('oat cortados');
  });

  it('extracts snippets cleanly after U+0130 characters and across emoji surrogate pairs', () => {
    const unicodeNotes: Note[] = [
      makeNote({
        id: 'u-istanbul',
        friendId: 'maya',
        noteDate: '2026-11-26',
        contentText: `${'İ'.repeat(40)} TARGET_WORD ${'x'.repeat(120)}`,
      }),
      makeNote({
        id: 'u-emoji',
        friendId: 'devon',
        noteDate: '2026-11-26',
        contentText: `x${'🎉'.repeat(25)}MATCH${'🚀'.repeat(50)}`,
      }),
    ];
    const targetHit = filterFriends(enriched, unicodeNotes, 'target_word');
    expect(targetHit).toHaveLength(1);
    expect(targetHit[0].matchedSnippet).toContain('TARGET_WORD');

    const emojiHit = filterFriends(enriched, unicodeNotes, 'match');
    expect(emojiHit).toHaveLength(1);
    const snippet = emojiHit[0].matchedSnippet ?? '';
    expect(snippet).toContain('MATCH');
    expect(snippet.isWellFormed()).toBe(true);
  });

  it('folds diacritics across names, pinned context, notes, and match bounds', () => {
    expect(normalizeSearchText('  Élise   du  Café  ')).toBe('elise du cafe');
    expect(normalizeSearchText('İstanbul')).toBe('istanbul');
    expect(normalizeSearchText('E\u0301lise')).toBe('elise');

    const intlFriends = computeFriendsWithStats(
      [
        makeFriend({ id: 'elise', firstName: 'Élise', pinnedContext: 'Lives in Montréal' }),
        makeFriend({ id: 'deniz', firstName: 'Deniz', lastNameOrTag: 'İstanbul' }),
      ],
      [],
      '2026-11-27',
    );
    const intlNotes: Note[] = [
      makeNote({
        id: 'n-cafe',
        friendId: 'deniz',
        noteDate: '2026-11-25',
        contentText: `${'x'.repeat(50)} Met E\u0301lise at the café near Beyoğlu ${'y'.repeat(80)}`,
      }),
    ];

    expect(filterFriends(intlFriends, intlNotes, 'elise').map((f) => f.id)).toEqual([
      'elise',
      'deniz',
    ]);
    expect(filterFriends(intlFriends, intlNotes, 'elise')[0].matchedSnippet).toBeNull();
    expect(filterFriends(intlFriends, intlNotes, 'elise')[1].matchedSnippet).toContain('E\u0301lise');
    expect(filterFriends(intlFriends, intlNotes, 'istanbul').map((f) => f.id)).toEqual(['deniz']);
    expect(filterFriends(intlFriends, intlNotes, 'montreal').map((f) => f.id)).toEqual(['elise']);
    expect(filterFriends(intlFriends, intlNotes, 'beyoglu')[0].matchedSnippet).toContain('Beyoğlu');

    const decomposedBounds = findSearchMatchBounds('E\u0301lise', 'e');
    expect(decomposedBounds).toEqual({ start: 0, end: 2 });
  });
});

describe('sortNotesChronologically', () => {
  const notes: Note[] = [
    makeNote({
      id: 'early',
      friendId: 'maya',
      noteDate: '2026-11-10',
      createdAt: '2026-11-10T08:00:00.000Z',
    }),
    makeNote({
      id: 'same-day-first',
      friendId: 'maya',
      noteDate: '2026-11-27',
      createdAt: '2026-11-27T09:00:00.000Z',
    }),
    makeNote({
      id: 'same-day-second',
      friendId: 'maya',
      noteDate: '2026-11-27',
      createdAt: '2026-11-27T18:30:00.000Z',
    }),
  ];

  it('orders newest first by noteDate DESC then createdAt DESC', () => {
    const sorted = sortNotesChronologically(notes, 'desc');
    expect(sorted.map((note) => note.id)).toEqual([
      'same-day-second',
      'same-day-first',
      'early',
    ]);
  });

  it('orders oldest first by noteDate ASC then createdAt ASC without mutating input', () => {
    const sorted = sortNotesChronologically(notes, 'asc');
    expect(sorted.map((note) => note.id)).toEqual([
      'early',
      'same-day-first',
      'same-day-second',
    ]);
    expect(notes[0].id).toBe('early');
  });

  it('orders same-day timestamps accurately across differing timezone offsets', () => {
    const offsetNotes: Note[] = [
      makeNote({
        id: 'earlier-utc',
        friendId: 'maya',
        noteDate: '2026-11-27',
        createdAt: '2026-11-27T17:00:00.000Z',
      }),
      makeNote({
        id: 'later-pst',
        friendId: 'maya',
        noteDate: '2026-11-27',
        createdAt: '2026-11-27T10:00:00-08:00',
      }),
    ];

    const desc = sortNotesChronologically(offsetNotes, 'desc');
    expect(desc.map((note) => note.id)).toEqual(['later-pst', 'earlier-utc']);
  });
});
