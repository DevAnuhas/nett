'use client';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export interface NoticeText {
  /** The words now (a countdown changes them every second). */
  text: string;
  /** Nothing left to count down (or nothing counting): the words will not change again. */
  final: boolean;
}

/**
 * A message that may count down. Screen readers hear it when it appears and once more when the
 * countdown ends (an alert re-read every second would drown everything else); the visible text
 * keeps counting.
 */
export function LiveNotice({
  notice,
  id,
  className,
}: {
  notice: NoticeText;
  id?: string;
  className?: string;
}) {
  const { text, final } = notice;
  const [announced, setAnnounced] = useState(text);
  const [announcedFinal, setAnnouncedFinal] = useState(final);
  if (final !== announcedFinal) {
    // Adjusting state while rendering (react.dev "storing information from previous renders").
    setAnnouncedFinal(final);
    setAnnounced(text);
  }
  return (
    <div id={id} role="alert" className={cn('text-sm font-medium text-attention', className)}>
      <span className="sr-only">{announced}</span>
      <span aria-hidden="true">{text}</span>
    </div>
  );
}
