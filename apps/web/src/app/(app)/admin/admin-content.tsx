import Link from 'next/link';
import { notFound } from 'next/navigation';
import { audited, NettError } from '@nett/server';
import { readAiAdmin } from '@nett/server/ai/admin.ts';
import { AI_POLICY } from '@nett/server/ai/config.ts';
import { AiAdminControls } from '@/components/settings/ai-admin-controls';
import { Button } from '@/components/ui/button';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';

function usd(microUsd: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 6,
  }).format(microUsd / 1_000_000);
}

function percent(part: number, total: number): string {
  return total === 0
    ? '—'
    : new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(part / total);
}

export async function AdminContent() {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const { settings, calls, decisions, failures } = await keepAlive(
    audited(
      getSql(),
      viewer.actor,
      {
        action: 'admin.ai_view',
        acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
      },
      readAiAdmin,
    ),
  ).catch((error: unknown) => {
    if (error instanceof NettError && error.code === 'not_found') notFound();
    throw error;
  });
  if (settings === null) notFound();

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-7">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Nett admin</h1>
        <nav aria-label="Capture operations" className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href="/admin/capture">Bank SMS formats</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/admin/merchant-logos">Merchant logos</Link>
          </Button>
        </nav>
      </header>
      <section aria-labelledby="ai-status" className="flex flex-col gap-3">
        <h2 id="ai-status" className="text-lg font-semibold">
          AI status
        </h2>
        {settings.disabled_reason === 'cap' ? (
          <output className="rounded-md border bg-muted p-3">
            AI reached its cap. Review spending before re-enabling it.
          </output>
        ) : null}
        {AI_POLICY.liveInferenceAuthorized ? null : <p>Live inference is off.</p>}
        <p className="nett-amount">
          {usd(settings.today_micro_usd)} spent today · {usd(settings.daily_cap_micro_usd)} cap
        </p>
        <AiAdminControls enabled={settings.global_enabled} capMicroUsd={settings.daily_cap_micro_usd} />
      </section>

      <section aria-labelledby="call-metrics" className="flex flex-col gap-3">
        <h2 id="call-metrics" className="text-lg font-semibold">
          Model requests
        </h2>
        {calls.length === 0 ? (
          <p>No settled requests in the last seven days.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Model</th>
                  <th scope="col">Prompt</th>
                  <th scope="col">Calls</th>
                  <th scope="col">Errors</th>
                  <th scope="col">Timeouts</th>
                  <th scope="col">p50 / p95</th>
                  <th scope="col">Spend</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((call) => (
                  <tr
                    key={`${call.day}/${call.kind}/${call.model}/${call.prompt_version}`}
                    className="border-t"
                  >
                    <td>{call.day}</td>
                    <td>{call.model}</td>
                    <td>
                      {call.prompt_version} · {call.kind}
                    </td>
                    <td>{call.calls}</td>
                    <td>{call.outages + call.invalid_outputs}</td>
                    <td>{call.timeouts}</td>
                    <td>
                      {call.p50_ms ?? '—'} / {call.p95_ms ?? '—'} ms
                    </td>
                    <td className="nett-amount">{usd(call.cost_micro_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="decision-metrics" className="flex flex-col gap-3">
        <h2 id="decision-metrics" className="text-lg font-semibold">
          Filing outcomes
        </h2>
        {decisions.length === 0 ? (
          <p>No category decisions in the last seven days.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {decisions.map((d) => {
              const total = d.auto_filed + d.asked + d.unavailable;
              return (
                <li
                  key={`${d.day}/${d.model}/${d.prompt_version}/${d.threshold_version}`}
                  className="rounded-md border p-3"
                >
                  <p>
                    {d.day} · {d.model} · {d.prompt_version} · {d.threshold_version}
                  </p>
                  <p>
                    {d.auto_filed} filed ({percent(d.auto_filed, total)}) · {d.asked} asked (
                    {percent(d.asked, total)}) · {d.unavailable} unavailable · {d.corrected} corrected (
                    {percent(d.corrected, d.auto_filed + d.asked)})
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="failed-jobs" className="flex flex-col gap-3">
        <h2 id="failed-jobs" className="text-lg font-semibold">
          Errors and failed jobs
        </h2>
        {failures.length === 0 ? (
          <p>No failures in the last seven days.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {failures.map((f) => (
              <li key={`${f.day}/${f.source}/${f.error}`}>
                {f.day} · {f.source} · {f.error} · {f.count}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="admin-planned">
        <h2 id="admin-planned" className="text-lg font-semibold">
          Planned dashboards
        </h2>
        <p className="text-sm text-muted-foreground">Capture health, message delivery and agent activity.</p>
      </section>
    </div>
  );
}
