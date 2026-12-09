import type { ReactElement } from 'react';

/**
 * A gap the owner or counsel fills before a legal page takes effect: a name, an address, a period,
 * a legal basis. Always visible and always in brackets, never an invented detail.
 */
export function Placeholder({ children }: { children: string }): ReactElement {
  return <mark>[{children}]</mark>;
}
