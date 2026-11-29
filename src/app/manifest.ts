/**
 * @fileoverview Progressive Web App manifest for installing Kith to mobile home screens.
 */

import type { MetadataRoute } from 'next';

/**
 * Generates the web app manifest served at /manifest.webmanifest.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Kith — Personal Relationship Journal',
    short_name: 'Kith',
    description:
      'Keep warm, chronological notes about your friends so you remember what matters every time you catch up.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#F4F1DE',
    theme_color: '#E07A5F',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
