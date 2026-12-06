'use client';
import { useMemo } from 'react';
import type { ProfileView } from '@nett/server/contracts.ts';
import { ActionButton } from '@/components/nett/action-button';
import { Select } from '@/components/nett/select';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PROFILE_HOURS, PROFILE_WEEKDAYS } from '@/lib/settings/profile';
import { useSaveProfile } from '@/lib/settings/use-save-profile';
import { useFormSubmit } from '@/lib/use-form-submit';

/** Your name, time zone and when nett speaks up. */
export function ProfileForm({ profile }: { profile: ProfileView }) {
  const { status, save } = useSaveProfile();
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone');
    const list = all.includes(profile.timeZone) ? all : [profile.timeZone, ...all];
    return list.map((z) => ({ value: z, label: z.replaceAll('_', ' ') }));
  }, [profile.timeZone]);
  const { onSubmit: submit, ready } = useFormSubmit(save);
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
      <Select
        label="Time zone"
        name="timeZone"
        options={zones}
        defaultValue={profile.timeZone}
        searchLabel="Search time zones"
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
        <Select
          label="Evening digest at"
          name="digestHour"
          options={PROFILE_HOURS}
          defaultValue={String(profile.digestHour)}
        />
        <Select
          label="Cash count on"
          name="cashCheckWeekday"
          options={PROFILE_WEEKDAYS}
          defaultValue={String(profile.cashCheckWeekday)}
        />
      </div>
      <ActionButton
        type="submit"
        label="Save profile"
        doneLabel="Saved"
        status={status}
        disabled={!ready}
        className="self-start"
      />
    </form>
  );
}
