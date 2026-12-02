'use server';
/** Lists for pickers opened on demand (fast add). Read-only and not audited. */
import { loadPickerData } from '@/lib/data/questions';
import type { Loaded } from '@/lib/data/load';
import type { PickerData } from '@/lib/data/types';

export async function pickerDataAction(): Promise<Loaded<PickerData>> {
  return loadPickerData();
}
