import { workspace } from '@nett/server';
import type { ProfileView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { ProfileForm } from './profile-form';
import { TrackFromForm } from './track-from-form';

export function ProfileSection({ profile, today }: { profile: ProfileView; today: string }) {
  return (
    <section id="profile" aria-labelledby="profile-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="profile-title" title="Profile" />
      <ProfileForm profile={profile} />
      <TrackFromForm
        trackFrom={profile.trackFrom}
        suggested={workspace.trackFromDefault(today)}
        today={today}
      />
    </section>
  );
}
