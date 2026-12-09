'use client';
import { useCallback, useState, useTransition } from 'react';
import type { ReactElement } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import styles from './mcp.module.css';

type CopyState = 'idle' | 'copied' | 'failed';

const LABELS: Readonly<Record<CopyState, string>> = {
  idle: 'Copy address',
  copied: 'Copied',
  failed: 'Select the address and copy it',
};

/**
 * The server's address, with a button that copies it. Without JavaScript, or where the browser
 * refuses, the address is still there to select: the button then says so instead of failing
 * silently.
 */
export function CopyAddress({ value }: { value: string }): ReactElement {
  const [state, setState] = useState<CopyState>('idle');
  const [, startTransition] = useTransition();

  const copy = useCallback(() => {
    startTransition(async () => {
      try {
        await navigator.clipboard.writeText(value);
        setState('copied');
      } catch {
        setState('failed');
      }
    });
  }, [value]);
  const reset = useCallback(() => {
    setState('idle');
  }, []);

  return (
    <div className={styles.address}>
      <code className={styles.addressValue}>{value}</code>
      <button
        type="button"
        className={cx(uiStyles.button, uiStyles.secondary, uiStyles.compact)}
        onClick={copy}
        onBlur={reset}
      >
        <span aria-live="polite">{LABELS[state]}</span>
      </button>
    </div>
  );
}
