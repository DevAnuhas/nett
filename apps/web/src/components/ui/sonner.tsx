'use client';

// The one place that renders toasts, so it imports sonner; sending one goes through lib/feedback/toasts.
import { Toaster as Sonner, type ToasterProps } from 'sonner';

/*
 * Nett: toasts are an ink slab in light and a raised dark surface in dark (tokens.css --toast-*),
 * with a mint action and no status icons; bottom centre on phones (above the tab bar), bottom
 * right on desktop. Colours follow data-theme through CSS variables, so the theme prop stays
 * 'light' and never fights the app's own theme switch.
 */
const TOASTER_STYLE = {
  '--normal-bg': 'var(--toast-bg)',
  '--normal-text': 'var(--toast-text)',
  '--normal-border': 'var(--toast-border)',
  '--border-radius': 'var(--radius-lg)',
  '--offset': '16px',
  '--mobile-offset': 'calc(var(--nett-tabbar-height) + env(safe-area-inset-bottom, 0px) + 12px)',
} as React.CSSProperties;

const TOAST_OPTIONS: ToasterProps['toastOptions'] = {
  unstyled: false,
  classNames: {
    toast: 'nett-toast gap-3! px-4! py-3!',
    title: 'font-medium! text-base!',
    description: 'text-[var(--toast-muted)]! text-sm!',
    actionButton:
      'bg-transparent! text-inverse-accent! font-semibold! text-base! h-10! px-3! rounded-md! hover:bg-[var(--toast-text)]/10!',
    cancelButton: 'bg-transparent! text-[var(--toast-muted)]! h-10! px-3!',
    closeButton: 'bg-[var(--toast-bg)]! text-[var(--toast-text)]! border-[var(--toast-border)]!',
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
