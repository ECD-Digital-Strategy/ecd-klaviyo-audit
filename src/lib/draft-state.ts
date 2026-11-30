/**
 * Whether a published report's draft has moved on from what the client sees.
 * The copy on the link is saved at `publishedAt`; anything changed after that
 * is a draft. Edit activity is recorded at most every few minutes, so this
 * session's own saves count too. A report with no saved copy yet is served
 * live, so there is nothing to republish.
 */
export function hasUnpublishedChanges({
  publishedAt,
  auditUpdatedAt,
  lastEditedAt,
  savedSincePublish,
}: {
  publishedAt: string | null;
  auditUpdatedAt?: string | null;
  lastEditedAt?: string | null;
  savedSincePublish: boolean;
}): boolean {
  if (!publishedAt) return false;
  if (savedSincePublish) return true;
  const published = Date.parse(publishedAt);
  // A few seconds of slack: publishing itself touches the audit row just before
  // the copy is saved.
  const after = (iso?: string | null) => Boolean(iso) && Date.parse(iso as string) > published + 5000;
  return after(auditUpdatedAt) || after(lastEditedAt);
}
