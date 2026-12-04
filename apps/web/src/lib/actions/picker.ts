'use server';
/** Lists for pickers opened on demand (the Add sheet). Read-only and not audited. */
import { loadAddForm } from '@/lib/data/add-form';
import type { Loaded } from '@/lib/data/load';
import type { AddFormData } from '@/lib/data/types';

/** The Add sheet's lists and the owner's time zone, read each time it opens. */
export async function addFormAction(): Promise<Loaded<AddFormData>> {
  return loadAddForm();
}
