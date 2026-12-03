/** The timeline's page heading: the account's name when scoped to one (design review 2). Pure. */
export function timelineTitle(
  accountId: string | null,
  places: readonly { id: string; name: string }[] | null,
): string {
  if (accountId === null || places === null) return 'Timeline';
  return places.find((p) => p.id === accountId)?.name ?? 'Timeline';
}
