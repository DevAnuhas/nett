import type { MetadataRoute } from 'next';
import { THEME_COLORS } from '@/lib/theme/theme';

/** Web App Manifest share_target (spec shape: files are { name, accept } descriptors). */
interface ShareTarget {
  action: string;
  method: 'POST';
  enctype: 'multipart/form-data';
  params: { files: { name: string; accept: string[] }[] };
}

/** Next types share_target files as DOM File objects; this narrows it to the spec's shape. */
type NettManifest = Omit<MetadataRoute.Manifest, 'share_target'> & { share_target: ShareTarget };

/** Installable PWA. share_target lets "Share > Nett" send a statement file straight to Import. */
export default function manifest(): NettManifest {
  const shareTarget: ShareTarget = {
    action: '/import/share',
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      files: [
        {
          name: 'statement',
          accept: [
            'text/csv',
            '.csv',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            '.xlsx',
            'application/vnd.ms-excel',
            '.xls',
          ],
        },
      ],
    },
  };
  return {
    id: '/',
    name: 'Nett',
    short_name: 'Nett',
    description: 'Your bank SMS and statements, reconciled to the cent.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: THEME_COLORS.light,
    theme_color: THEME_COLORS.light,
    categories: ['finance', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    share_target: shareTarget,
  };
}
