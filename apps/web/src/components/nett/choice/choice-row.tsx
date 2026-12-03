'use client';
import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ChoiceRowProps {
  id: string;
  itemKey: string;
  name: string;
  selected: boolean;
  active: boolean;
  index: number;
  onChoose: (key: string) => void;
  onHover: (index: number) => void;
  children: ReactNode;
}

/**
 * One [option]. Keys live on the search field or the list (aria-activedescendant), so a row only
 * takes a tap or a click; the active row is tinted, and a pressed row darkens.
 */
export function ChoiceRow({
  id,
  itemKey,
  name,
  selected,
  active,
  index,
  onChoose,
  onHover,
  children,
}: ChoiceRowProps) {
  const handleClick = useCallback(() => {
    onChoose(itemKey);
  }, [itemKey, onChoose]);
  const handleMove = useCallback(() => {
    onHover(index);
  }, [index, onHover]);
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- keys live on the search field or the list
    <div
      // A native <option> cannot hold a tile, a badge or a check: an ARIA listbox option.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- see above
      role="option"
      tabIndex={-1}
      id={id}
      aria-selected={selected}
      aria-label={name}
      data-active={active}
      onClick={handleClick}
      onPointerMove={handleMove}
      className={cn(
        'flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-2 py-2 outline-none active:bg-accent',
        active && 'bg-muted',
      )}
    >
      {children}
    </div>
  );
}
