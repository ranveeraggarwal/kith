/**
 * @fileoverview Next.js configuration for the Kith application, enforcing
 * production deployment guards and static HTTP security headers.
 */

import type { NextConfig } from 'next';

import { getStaticSecurityHeaders } from './src/lib/security-headers';
import {
  assertProductionSupabaseConfig,
  isPreviewModeExplicitlyAllowed,
  isSupabaseConfigured,
  isVercelProductionDeploy,
} from './src/lib/supabase/config';

assertProductionSupabaseConfig();

if (
  process.env.NODE_ENV === 'production' &&
  !isSupabaseConfigured() &&
  !isPreviewModeExplicitlyAllowed() &&
  !isVercelProductionDeploy()
) {
  console.warn(
    '[Kith] Building in production mode without NEXT_PUBLIC_SUPABASE_URL and ' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY. The app will run in Local Preview Mode ' +
      '(browser-only storage). Set Supabase credentials for cloud persistence ' +
      'or set NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1 to acknowledge preview mode.',
  );
}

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
    ];
  },
};

export default nextConfig;

