'use client';
import { useCallback, useRef } from 'react';
import type { PointerEvent } from 'react';

const THRESHOLD = 72;

/** Horizontal swipe on touch: left = next card, right = previous. Vertical scrolling is untouched. */
export function useSwipe(onSwipe: (direction: -1 | 1) => void) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const handlePointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch') return;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    // The card follows the finger 1:1 while this is set; its transition is only for the snap back.
    event.currentTarget.dataset.dragging = 'true';
  }, []);
  const handlePointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const s = start.current;
    if (s === null || s.id !== event.pointerId) return;
    const dx = event.clientX - s.x;
    const dy = event.clientY - s.y;
    if (Math.abs(dx) > Math.abs(dy)) event.currentTarget.style.transform = `translateX(${dx * 0.35}px)`;
  }, []);
  const handlePointerEnd = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const s = start.current;
      start.current = null;
      delete event.currentTarget.dataset.dragging;
      event.currentTarget.style.removeProperty('transform');
      if (s === null || s.id !== event.pointerId) return;
      const dx = event.clientX - s.x;
      const dy = event.clientY - s.y;
      if (Math.abs(dx) >= THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
    },
    [onSwipe],
  );
  return {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerEnd,
    onPointerCancel: handlePointerEnd,
  };
}
