'use client';
import { useCallback } from 'react';
import { Select } from '@/components/nett/select';
import { DEFAULT_TOKEN_EXPIRY, TOKEN_EXPIRY_OPTIONS, parseTokenExpiry } from '@/lib/settings/token-expiry';
import type { TokenExpiry } from '@/lib/settings/token-expiry';

interface TokenExpiryChoiceProps {
  value: TokenExpiry;
  onChange: (value: TokenExpiry) => void;
}

/** "Expires": Never, After 30 days, After 90 days or After a year (the iPhone app's choices). */
export function TokenExpiryChoice({ value, onChange }: TokenExpiryChoiceProps) {
  const handleChange = useCallback(
    (next: string) => {
      onChange(parseTokenExpiry(next) ?? DEFAULT_TOKEN_EXPIRY);
    },
    [onChange],
  );
  return <Select label="Expires" options={TOKEN_EXPIRY_OPTIONS} value={value} onValueChange={handleChange} />;
}
