'use client';
import { RefreshCw } from 'lucide-react';
import { useCallback } from 'react';
import { Button } from '@/components/ui/button';

export function ReloadButton() {
  const handleReload = useCallback(() => {
    globalThis.location.reload();
  }, []);
  return (
    <Button onClick={handleReload} className="self-start">
      <RefreshCw aria-hidden="true" />
      Try again
    </Button>
  );
}
