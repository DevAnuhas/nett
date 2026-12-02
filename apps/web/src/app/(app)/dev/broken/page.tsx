import { notFound } from 'next/navigation';
import { isProduction } from '@/env';

/** Development only: throws, so the in-app error screen can be seen and screenshotted. */
export default function BrokenPage(): never {
  if (isProduction()) notFound();
  throw new Error('Synthetic render error (dev only) to show the error screen');
}
