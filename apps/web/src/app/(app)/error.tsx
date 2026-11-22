'use client';
import { RouteError } from '@/components/nett/route-error';

/** A screen inside the app failed to render: the shell stays, this takes the page's place. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col py-6">
      <RouteError error={error} retry={retry} />
    </div>
  );
}
