import { FilePen } from 'lucide-react';

/**
 * Shown on every legal page until the owner approves its text (D-108): the pages are public, so a
 * visitor must never read a draft as terms that bind anyone.
 */
export function DraftMarker() {
  return (
    <aside
      aria-label="Draft status"
      className="flex items-start gap-3 rounded-lg border border-attention/40 bg-attention-tint p-4 text-attention"
    >
      <FilePen aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold">Draft for review: not yet in effect</p>
        <p className="text-sm">
          Nett’s owner has not approved this page yet. Its wording will change, and it does not bind you or
          Nett until it says it is in effect.
        </p>
      </div>
    </aside>
  );
}
