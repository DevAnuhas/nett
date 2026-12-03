/** One quiet line where a demo Settings section would otherwise look empty. */
export function DemoNote({ note }: { note: string | null }) {
  return note === null ? null : <p className="text-sm text-subtle">{note}</p>;
}
