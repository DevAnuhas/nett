import { AppShell } from '@/components/shell/app-shell';

export default function SignedInLayout({ children }: LayoutProps<'/'>) {
  return <AppShell>{children}</AppShell>;
}
