'use client';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback } from 'react';
import { Button } from '@/components/ui/button';

interface StackHeaderProps {
  position: number;
  total: number;
  onGo: (direction: -1 | 1) => void;
}

/** "Question 2 of 6" with previous/next, for the full Questions page. */
export function StackHeader({ position, total, onGo }: StackHeaderProps) {
  const handlePrevious = useCallback(() => {
    onGo(-1);
  }, [onGo]);
  const handleNext = useCallback(() => {
    onGo(1);
  }, [onGo]);
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="nett-amount text-sm text-subtle" aria-live="polite">
        Question {position} of {total}
      </p>
      <div className="flex gap-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={handlePrevious}
          disabled={position <= 1}
          aria-label="Previous question"
          aria-keyshortcuts="ArrowLeft"
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleNext}
          disabled={position >= total}
          aria-label="Next question"
          aria-keyshortcuts="ArrowRight"
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
