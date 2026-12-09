import Link from 'next/link';
import { MoneyProse } from '@/components/nett/money-prose';
import { Button } from '@/components/ui/button';

/**
 * Home's hero before the first payday: no number and no placeholder for one, only why (D-129), and
 * "Add an account" for someone who has none.
 */
export function HeroNoPayday({ line, offerAddAccount }: { line: string; offerAddAccount: boolean }) {
  return (
    <>
      <p className="max-w-[46ch] text-lg text-muted-foreground">
        <MoneyProse text={line} />
      </p>
      {offerAddAccount ? (
        // Outline: the setup card below carries the one filled call to action.
        <Button asChild variant="outline" className="mt-2 self-start">
          <Link href="/onboarding?step=accounts">Add an account</Link>
        </Button>
      ) : null}
    </>
  );
}
