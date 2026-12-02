'use client';

import { Toaster as Sonner, type ToasterProps } from 'sonner';

/*
 * nett: toasts are an ink slab with a mint action, no status icons, bottom centre on phones
 * (above the tab bar) and bottom right on desktop. Colours follow data-theme through CSS
 * variables, so the theme prop stays 'light' and never fights the app's own theme switch.
 */
const TOASTER_STYLE = {
  '--normal-bg': 'var(--foreground)',
  '--normal-text': 'var(--background)',
  '--normal-border': 'transparent',
  '--border-radius': 'var(--radius-lg)',
  '--offset': '16px',
  '--mobile-offset': 'calc(var(--nett-tabbar-height) + env(safe-area-inset-bottom, 0px) + 12px)',
} as React.CSSProperties;

const TOAST_OPTIONS: ToasterProps['toastOptions'] = {
  unstyled: false,
  classNames: {
    toast: 'nett-toast gap-3! px-4! py-3!',
    title: 'font-medium! text-base!',
    description: 'text-background/70! text-sm!',
    actionButton:
      'bg-transparent! text-mint! font-semibold! text-base! h-10! px-3! rounded-md! hover:bg-background/10! dark:text-positive!',
    cancelButton: 'bg-transparent! text-background/70! h-10! px-3!',
    closeButton: 'bg-foreground! text-background! border-background/20!',
  },
};

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
      position="bottom-right"
      className="toaster group"
      style={TOASTER_STYLE}
      toastOptions={TOAST_OPTIONS}
      visibleToasts={3}
      {...props}
    />
  );
}

export { Toaster };
