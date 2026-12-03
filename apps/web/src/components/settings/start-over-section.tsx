import { workspace } from '@nett/server';
import { SectionHeader } from '@/components/nett/section-header';
import { StartOverButton } from './start-over-button';

/**
 * Danger zone: what Start over deletes and keeps (the same lists the reset uses, from
 * workspace.startOverList), then Start over through the ConfirmSheet. Placement and copy proposed:
 * owner to confirm.
 */
export function StartOverSection({ demo }: { demo: boolean }) {
  const lists = [
    { title: 'Deletes', items: workspace.startOverList('wiped') },
    { title: 'Keeps', items: workspace.startOverList('kept') },
  ];
  return (
    <section id="start-over" aria-labelledby="start-over-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="start-over-title" title="Start over" />
      <div className="flex flex-col gap-4 rounded-lg border border-destructive/35 bg-card p-4">
        {lists.map((list) => (
          <div key={list.title} className="flex flex-col gap-1">
            <p className="text-sm font-medium">{list.title}</p>
            <ul className="list-disc pl-5 text-sm text-muted-foreground">
              {list.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
        {demo ? <p className="text-sm text-muted-foreground">Not available in the demo.</p> : null}
        <StartOverButton disabled={demo} />
      </div>
    </section>
  );
}
