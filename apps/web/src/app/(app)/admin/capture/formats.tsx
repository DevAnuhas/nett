import { notFound } from 'next/navigation';
import { audited, capture, NettError } from '@nett/server';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';

const banks = { combank: 'Commercial Bank', sampath: 'Sampath Bank', other: 'Other' } as const;
const shapes = {
  amount: 'Amount',
  amount_date: 'Amount and date',
  date: 'Date',
  unlabelled: 'Unlabelled',
} as const;

export async function CaptureFormats() {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const rows = await keepAlive(
    audited(
      getSql(),
      viewer.actor,
      {
        action: 'admin.capture_formats',
        acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
      },
      capture.captureFormatCounts,
    ),
  ).catch((error: unknown) => {
    if (error instanceof NettError && error.code === 'not_found') notFound();
    throw error;
  });
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <h1 className="text-3xl font-semibold">Bank SMS formats</h1>
      <p className="text-sm text-muted-foreground">
        These counts cover forwarded alerts that Nett could not read.
      </p>
      {rows.length === 0 ? (
        <p>No unrecognised formats in the last seven days.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Bank</th>
                <th scope="col">Shape</th>
                <th scope="col">Messages</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.day}/${row.bank}/${row.shape}`} className="border-t">
                  <td>{row.day}</td>
                  <td>{banks[row.bank]}</td>
                  <td>{shapes[row.shape]}</td>
                  <td>{row.messages}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
