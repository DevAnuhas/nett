import { Kbd } from '@/components/ui/kbd';

/** Discreet keyboard help, desktop only. */
export function ShortcutHints() {
  return (
    <p className="hidden items-center gap-x-3 gap-y-1 text-sm text-subtle lg:flex lg:flex-wrap">
      <span className="inline-flex items-center gap-1">
        <Kbd>1</Kbd>–<Kbd>4</Kbd> answer
      </span>
      <span className="inline-flex items-center gap-1">
        <Kbd>↵</Kbd> selected
      </span>
      <span className="inline-flex items-center gap-1">
        <Kbd>←</Kbd>
        <Kbd>→</Kbd> move
      </span>
      <span className="inline-flex items-center gap-1">
        <Kbd>S</Kbd> skip
      </span>
    </p>
  );
}
