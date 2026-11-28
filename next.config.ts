/**
 * @fileoverview Next.js configuration for the Kith application enforcing
 * static HTTP security headers across all routes.
 */

import type { NextConfig } from 'next';

import { getStaticSecurityHeaders } from './src/lib/security-headers';

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: getStaticSecurityHeaders(),
      },
      {
        source: '/manifest.webmanifest',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
