import type { ProfileView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { ProfileForm } from './profile-form';

export function ProfileSection({ profile }: { profile: ProfileView }) {
  return (
    <section id="profile" aria-labelledby="profile-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="profile-title" title="Profile" />
      <ProfileForm profile={profile} />
    </section>
  );
}
