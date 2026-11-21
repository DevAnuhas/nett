'use client';
import { useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

function showRuleToast(): void {
  toast('Saved as a rule', {
    id: 'design-rule-toast',
    description: 'SAMPLE MARKET will be filed under Groceries from now on.',
    duration: Number.POSITIVE_INFINITY,
    action: { label: 'Undo', onClick: noop },
  });
}

function noop(): void {
  // The design page only shows the toast; there is nothing to undo.
}

/** Shows the toast on load so screenshots capture it, and again on demand. */
export function ToastDemo() {
  useEffect(() => {
    showRuleToast();
  }, []);
  const handleShow = useCallback(() => {
    showRuleToast();
  }, []);
  return (
    <Button variant="outline" onClick={handleShow}>
      Show toast
    </Button>
  );
}
