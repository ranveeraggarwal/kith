/**
 * @fileoverview Deterministic seed fixture data for Playwright E2E tests
 * injected into Kith's local IndexedDB (`kith-local-journal-v1`).
 */

/** Relative local calendar date strings used to build seeded E2E notes. */
export interface SeedDates {
  today: string;
  yesterday: string;
  days5: string;
  days12: string;
  days23: string;
  days35: string;
  days60: string;
}

/** Seeded IndexedDB friends and notes payload for E2E journeys. */
export interface SeedJournalPayload {
  friends: Array<{
    id: string;
    firstName: string;
    lastNameOrTag: string | null;
    pinnedContext: string;
    avatarKey: string | null;
    avatarDriveFileId: string | null;
    avatarMimeType: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  notes: Array<{
    id: string;
    userId: string;
    friendId: string;
    contentHtml: string;
    contentText: string;
    noteDate: string;
    isMeetup: boolean;
    createdAt: string;
    updatedAt: string;
  }>;
}

/** Builds 4 realistic friends and 9 notes relative to today's local date. */
export function buildSeedJournalPayload(dates: SeedDates): SeedJournalPayload {
  return {
    friends: [
      {
        id: 'demo-friend-maya',
        firstName: 'Maya',
        lastNameOrTag: 'Design studio',
        pinnedContext: 'Partner: Sam · Peanut allergy · Moving to Brooklyn in spring',
        avatarKey: null,
        avatarDriveFileId: null,
        avatarMimeType: null,
        createdAt: '2026-10-04T12:00:00.000Z',
        updatedAt: '2026-10-04T12:00:00.000Z',
      },
      {
        id: 'demo-friend-devon',
        firstName: 'Devon',
        lastNameOrTag: 'Running club',
        pinnedContext: 'Training for Chicago Marathon · Loves cortados',
        avatarKey: null,
        avatarDriveFileId: null,
        avatarMimeType: null,
        createdAt: '2026-10-03T12:00:00.000Z',
        updatedAt: '2026-10-03T12:00:00.000Z',
      },
      {
        id: 'demo-friend-priya-college',
        firstName: 'Priya',
        lastNameOrTag: 'College',
        pinnedContext: 'Works on climate hardware · Sister lives in Lisbon',
        avatarKey: null,
        avatarDriveFileId: null,
        avatarMimeType: null,
        createdAt: '2026-10-02T12:00:00.000Z',
        updatedAt: '2026-10-02T12:00:00.000Z',
      },
      {
        id: 'demo-friend-priya-work',
        firstName: 'Priya',
        lastNameOrTag: 'Work',
        pinnedContext: 'Staff frontend engineer · Prefers green tea',
        avatarKey: null,
        avatarDriveFileId: null,
        avatarMimeType: null,
        createdAt: '2026-10-01T12:00:00.000Z',
        updatedAt: '2026-10-01T12:00:00.000Z',
      },
    ],
    notes: [
      {
        id: 'n-maya-1',
        userId: 'local',
        friendId: 'demo-friend-maya',
        contentHtml: '<p>Coffee walk in the park. Excited about the Brooklyn move.</p>',
        contentText: 'Coffee walk in the park. Excited about the Brooklyn move.',
        noteDate: dates.today,
        isMeetup: true,
        createdAt: '2026-11-28T10:00:00.000Z',
        updatedAt: '2026-11-28T10:00:00.000Z',
      },
      {
        id: 'n-maya-2',
        userId: 'local',
        friendId: 'demo-friend-maya',
        contentHtml: '<p>Visited ceramics gallery together.</p>',
        contentText: 'Visited ceramics gallery together.',
        noteDate: dates.days12,
        isMeetup: true,
        createdAt: '2026-11-16T10:00:00.000Z',
        updatedAt: '2026-11-16T10:00:00.000Z',
      },
      {
        id: 'n-maya-3',
        userId: 'local',
        friendId: 'demo-friend-maya',
        contentHtml: '<p>Brunch with Sam.</p>',
        contentText: 'Brunch with Sam.',
        noteDate: dates.days35,
        isMeetup: true,
        createdAt: '2026-10-24T10:00:00.000Z',
        updatedAt: '2026-10-24T10:00:00.000Z',
      },
      {
        id: 'n-devon-1',
        userId: 'local',
        friendId: 'demo-friend-devon',
        contentHtml: '<p>Morning tempo run and cortados after.</p>',
        contentText: 'Morning tempo run and cortados after.',
        noteDate: dates.days5,
        isMeetup: true,
        createdAt: '2026-11-23T10:00:00.000Z',
        updatedAt: '2026-11-23T10:00:00.000Z',
      },
      {
        id: 'n-devon-2',
        userId: 'local',
        friendId: 'demo-friend-devon',
        contentHtml: '<p>Signed up for Chicago Marathon.</p>',
        contentText: 'Signed up for Chicago Marathon.',
        noteDate: dates.days35,
        isMeetup: true,
        createdAt: '2026-10-24T10:00:00.000Z',
        updatedAt: '2026-10-24T10:00:00.000Z',
      },
      {
        id: 'n-priya-1',
        userId: 'local',
        friendId: 'demo-friend-priya-college',
        contentHtml: '<p>Gift idea: Portuguese ceramic mug for her birthday.</p>',
        contentText: 'Gift idea: Portuguese ceramic mug for her birthday.',
        noteDate: dates.yesterday,
        isMeetup: false,
        createdAt: '2026-11-27T10:00:00.000Z',
        updatedAt: '2026-11-27T10:00:00.000Z',
      },
      {
        id: 'n-priya-2',
        userId: 'local',
        friendId: 'demo-friend-priya-college',
        contentHtml: '<p>Shipped their new grid battery dashboard at work.</p>',
        contentText: 'Shipped their new grid battery dashboard at work.',
        noteDate: dates.days23,
        isMeetup: true,
        createdAt: '2026-11-05T10:00:00.000Z',
        updatedAt: '2026-11-05T10:00:00.000Z',
      },
      {
        id: 'n-priya-3',
        userId: 'local',
        friendId: 'demo-friend-priya-college',
        contentHtml: '<p>Planning a trip to Lisbon next summer.</p>',
        contentText: 'Planning a trip to Lisbon next summer.',
        noteDate: dates.days35,
        isMeetup: true,
        createdAt: '2026-10-24T10:00:00.000Z',
        updatedAt: '2026-10-24T10:00:00.000Z',
      },
      {
        id: 'n-priya-4',
        userId: 'local',
        friendId: 'demo-friend-priya-college',
        contentHtml: '<p>Caught up over ramen.</p>',
        contentText: 'Caught up over ramen.',
        noteDate: dates.days60,
        isMeetup: true,
        createdAt: '2026-09-29T10:00:00.000Z',
        updatedAt: '2026-09-29T10:00:00.000Z',
      },
    ],
  };
}
