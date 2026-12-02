'use client';
import { ChevronDown, CircleUser, LogOut } from 'lucide-react';
import { useCallback, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { signOutAction } from '@/lib/actions/session';
import { parsePreference } from '@/lib/theme/theme';
import { setThemePreference } from '@/lib/theme/theme-store';
import { useThemePreference } from '@/lib/theme/use-theme-preference';

interface AccountMenuProps {
  variant: 'header' | 'sidebar';
}

/** Appearance and sign out. Settings has its own place in the navigation. */
export function AccountMenu({ variant }: AccountMenuProps) {
  const preference = useThemePreference();
  const handleTheme = useCallback((value: string) => {
    setThemePreference(parsePreference(value));
  }, []);
  const [, startTransition] = useTransition();
  const handleSignOut = useCallback(() => {
    startTransition(async () => {
      await signOutAction();
    });
  }, []);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === 'header' ? (
          <Button variant="ghost" size="icon" aria-label="Account">
            <CircleUser aria-hidden="true" />
          </Button>
        ) : (
          <Button variant="ghost" className="w-full justify-start gap-3 px-3 text-muted-foreground">
            <CircleUser aria-hidden="true" className="size-5" />
            <span className="flex-1 text-left">Account</span>
            <ChevronDown aria-hidden="true" className="size-4" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={variant === 'header' ? 'end' : 'start'} className="w-60">
        <DropdownMenuLabel className="text-sm text-subtle">Appearance</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={preference} onValueChange={handleTheme}>
          <DropdownMenuRadioItem value="system">Match this device</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleSignOut}>
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
