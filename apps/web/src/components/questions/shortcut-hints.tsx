import { Kbd } from '@/components/ui/kbd';
import { numberedOptions } from '@/lib/questions/keys';

/** Discreet keyboard help, desktop only. The number range matches the keys this card answers to. */
export function ShortcutHints({ optionCount }: { optionCount: number }) {
  const numbered = numberedOptions(optionCount);
  return (
    <p className="hidden items-center gap-x-3 gap-y-1 text-sm text-subtle lg:flex lg:flex-wrap">
      {numbered === 0 ? null : (
        <span className="inline-flex items-center gap-1">
          <Kbd>1</Kbd>
          {numbered > 1 ? (
            <>
              –<Kbd>{numbered}</Kbd>
            </>
          ) : null}
          answer
        </span>
      )}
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
