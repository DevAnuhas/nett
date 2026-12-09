import type { ReactElement } from 'react';
import { illustrationSrc } from '@/lib/illustrations';
import type { Illustration } from '@/lib/illustrations';

interface PictureProps {
  illustration: Illustration;
  className?: string;
}

/**
 * One of the licensed 3D objects, as its maker made it. Decorative: the words beside it carry the
 * meaning, so it has an empty alt. Its size is set, so nothing shifts when it loads.
 */
export function Picture({ illustration, className }: PictureProps): ReactElement {
  return (
    // oxlint-disable-next-line nextjs/no-img-element -- next/image writes a style attribute, which the Content-Security-Policy refuses; this file is already the size it is shown at
    <img
      className={className}
      src={illustrationSrc(illustration)}
      alt=""
      width={illustration.width}
      height={illustration.height}
      loading="lazy"
      decoding="async"
    />
  );
}
