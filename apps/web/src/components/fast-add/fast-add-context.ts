'use client';
import { createContext, use } from 'react';

export interface FastAddApi {
  open: () => void;
}

export const FastAddContext = createContext<FastAddApi | null>(null);

export function useFastAdd(): FastAddApi {
  const api = use(FastAddContext);
  if (api === null) throw new Error('useFastAdd must be used inside <FastAddProvider>');
  return api;
}
