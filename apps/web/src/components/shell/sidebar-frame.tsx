import type { ReactNode } from 'react';

/**
 * The desktop sidebar's frame, from 1024 px: fixed to the window's height, and scrolling on its own.
 * A short window (a laptop at 125% zoom, 200% zoom on a large screen) is shorter than its items,
 * and the Account menu (appearance, sign out) at the bottom would otherwise be cut off with no way
 * to reach it.
 */
export function SidebarFrame({ children }: { children: ReactNode }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[var(--nett-sidebar-width)] flex-col overflow-y-auto overscroll-contain border-r px-4 py-6 lg:flex">
      {children}
    </aside>
  );
}
