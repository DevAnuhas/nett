import { connection } from 'next/server';
import { Button } from '@/components/ui/button';
import { demoConfigured, uiFixturesEnabled } from '@/env';
import { signInDemoAction } from '@/lib/actions/auth';

/** "Explore the demo", only when demo credentials are configured. Read per request, never at build. */
export async function DemoEntry() {
  await connection();
  if (!demoConfigured() && !uiFixturesEnabled()) return null;
  return (
    <form action={signInDemoAction} className="flex flex-col gap-2 border-t pt-6">
      <Button type="submit" variant="secondary" size="lg">
        Explore the demo
      </Button>
      <p className="text-sm text-subtle">
        A sample workspace with invented banks, merchants and people. It resets every night.
      </p>
    </form>
  );
}
