import { WifiOff } from 'lucide-react';

export function OfflineNotice() {
  return (
    <output className="flex items-center gap-2.5 bg-foreground px-4 py-2.5 text-sm text-background lg:rounded-md">
      <WifiOff aria-hidden="true" size={16} strokeWidth={1.75} className="shrink-0" />
      <span>You are offline. nett will finish what you started when the connection is back.</span>
    </output>
  );
}
