/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { hasUnpublishedChanges } from './draft-state';

const published = '2026-11-30T10:00:00.000Z';

describe('hasUnpublishedChanges', () => {
  it('is false with no saved copy (the link is still served live)', () => {
    expect(hasUnpublishedChanges({ publishedAt: null, savedSincePublish: true })).toBe(false);
  });
  it('is true after a save in this session', () => {
    expect(hasUnpublishedChanges({ publishedAt: published, savedSincePublish: true })).toBe(true);
  });
  it('is true when the audit or edit activity is newer than the copy', () => {
    expect(hasUnpublishedChanges({ publishedAt: published, auditUpdatedAt: '2026-11-30T11:00:00.000Z', savedSincePublish: false })).toBe(true);
    expect(hasUnpublishedChanges({ publishedAt: published, lastEditedAt: '2026-11-30T10:30:00.000Z', savedSincePublish: false })).toBe(true);
  });
  it('ignores the audit row touched by publishing itself and older edits', () => {
    expect(hasUnpublishedChanges({
      publishedAt: published,
      auditUpdatedAt: '2026-11-30T10:00:02.000Z',
      lastEditedAt: '2026-11-30T09:00:00.000Z',
      savedSincePublish: false,
    })).toBe(false);
  });
});
