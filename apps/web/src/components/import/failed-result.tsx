import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ImportHeading } from './import-heading';

/** The file was stored but no plug-in could read it. */
export function FailedResult() {
  return (
    <div className="flex flex-col gap-8">
      <ImportHeading glyph="unverified" title="nett couldn’t read this file" attention>
        <p>It was kept, but no bank format matched it, so nothing in your ledger changed.</p>
      </ImportHeading>
      <section aria-labelledby="formats" className="flex flex-col gap-2">
        <h2 id="formats" className="text-lg font-semibold">
          Files nett reads
        </h2>
        <ul className="flex flex-col gap-1.5 text-muted-foreground">
          <li>ComBank: the CSV statement from Internet Banking</li>
          <li>Sampath: the XLSX statement from Vishwa</li>
        </ul>
      </section>
      <Button asChild className="self-start">
        <Link href="/import">Try another file</Link>
      </Button>
    </div>
  );
}
