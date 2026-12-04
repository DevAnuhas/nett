'use server';
/** What sheets read when they open (the Add sheet, Settle up). Read-only and not audited. */
import { loadAddForm } from '@/lib/data/add-form';
import type { Loaded } from '@/lib/data/load';
import type { AddFormData } from '@/lib/data/types';
import { getViewer } from '@/lib/data/viewer';

/** The Add sheet's lists and the owner's time zone, read each time it opens. */
export async function addFormAction(): Promise<Loaded<AddFormData>> {
  return loadAddForm();
}

/** Today in the owner's time zone by the server's clock, for a sheet opened long after its page loaded. */
export async function ownerTodayAction(): Promise<string> {
  const viewer = await getViewer();
  return viewer.today;
}
