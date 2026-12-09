'use client';
import { RotateCw } from 'lucide-react';
import type { ReactElement } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';

/** "Try again" on the error page: asks for the page once more. */
export function RetryButton({ retry }: { retry: () => void }): ReactElement {
  return (
    <button type="button" className={cx(uiStyles.button, uiStyles.secondary)} onClick={retry}>
      <RotateCw aria-hidden="true" size={18} />
      Try again
    </button>
  );
}
