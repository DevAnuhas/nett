'use client';
import { useCallback, useMemo, useTransition } from 'react';
import { toast } from 'sonner';
import type { ProfileView } from '@nett/server/contracts.ts';
import { NativeSelect } from '@/components/nett/native-select';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { updateProfileAction } from '@/lib/actions/settings';
import { profilePatch, PROFILE_HOURS, PROFILE_WEEKDAYS } from '@/lib/settings/profile';
import { useFormSubmit } from '@/lib/use-form-submit';

/** Your name, time zone and when nett speaks up. */
export function ProfileForm({ profile }: { profile: ProfileView }) {
  const [pending, startTransition] = useTransition();
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone');
    const list = all.includes(profile.timeZone) ? all : [profile.timeZone, ...all];
    return list.map((z) => ({ value: z, label: z.replaceAll('_', ' ') }));
  }, [profile.timeZone]);
  const handleSave = useCallback((data: FormData) => {
    const patch = profilePatch(data);
    if (patch === null) {
      toast('Check the details', { description: 'The alert threshold is a whole number of rupees.' });
      return;
    }
    startTransition(async () => {
      const result = await updateProfileAction(patch);
      if (result.ok) toast('Profile saved');
      else toast(result.error.title, { description: result.error.message });
    });
  }, []);
  const { onSubmit: submit, ready } = useFormSubmit(handleSave);
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <Field>
        <FieldLabel htmlFor="profile-name">Your name</FieldLabel>
        <Input
          id="profile-name"
          name="displayName"
          defaultValue={profile.displayName ?? ''}
          autoComplete="given-name"
        />
      </Field>
      <NativeSelect
        id="profile-zone"
        name="timeZone"
        label="Time zone"
        options={zones}
        defaultValue={profile.timeZone}
        hint="SMS times and 'today' follow this."
      />
      <Field>
        <FieldLabel htmlFor="profile-threshold">Alert me at once from (Rs)</FieldLabel>
        <Input
          id="profile-threshold"
          name="pushThreshold"
          inputMode="numeric"
          defaultValue={String(profile.pushThresholdMajor)}
          className="nett-amount"
        />
        <FieldDescription>Smaller questions wait for the evening digest.</FieldDescription>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <NativeSelect
          id="profile-digest"
          name="digestHour"
          label="Evening digest at"
          options={PROFILE_HOURS}
          defaultValue={String(profile.digestHour)}
        />
        <NativeSelect
          id="profile-cash"
          name="cashCheckWeekday"
          label="Cash count on"
          options={PROFILE_WEEKDAYS}
          defaultValue={String(profile.cashCheckWeekday)}
        />
      </div>
      <Button type="submit" disabled={pending || !ready} aria-busy={pending || !ready} className="self-start">
        Save profile
      </Button>
    </form>
  );
}
