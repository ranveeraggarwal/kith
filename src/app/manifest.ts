/**
 * @fileoverview Progressive Web App manifest for installing Kith to mobile home screens.
 */

import type { MetadataRoute } from 'next';

/**
 * Generates the web app manifest served at /manifest.webmanifest.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Kith — Personal Relationship Journal',
    short_name: 'Kith',
    description:
      'Keep warm, chronological notes about your friends so you remember what matters every time you catch up.',
    start_url: '/',
    display: 'standalone',
    background_color: '#FAF7F2',
    theme_color: '#B44C31',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
      {
        src: '/apple-icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
  };
}
