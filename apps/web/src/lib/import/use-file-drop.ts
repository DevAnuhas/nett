'use client';
import { useEffect, useState } from 'react';

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') === true;
}

/**
 * Accepts a file dropped anywhere on the page (and stops the browser from opening it instead).
 * Returns whether a file is being dragged over the window, for the drop highlight.
 */
export function useFileDrop(enabled: boolean, onFile: (file: File) => void): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    function handleEnter(event: DragEvent): void {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    }
    function handleLeave(event: DragEvent): void {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    }
    function handleOver(event: DragEvent): void {
      if (hasFiles(event)) event.preventDefault();
    }
    function handleDrop(event: DragEvent): void {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const file = event.dataTransfer?.files[0];
      if (enabled && file !== undefined) onFile(file);
    }
    globalThis.addEventListener('dragenter', handleEnter);
    globalThis.addEventListener('dragleave', handleLeave);
    globalThis.addEventListener('dragover', handleOver);
    globalThis.addEventListener('drop', handleDrop);
    return () => {
      globalThis.removeEventListener('dragenter', handleEnter);
      globalThis.removeEventListener('dragleave', handleLeave);
      globalThis.removeEventListener('dragover', handleOver);
      globalThis.removeEventListener('drop', handleDrop);
    };
  }, [enabled, onFile]);
  return dragging;
}
