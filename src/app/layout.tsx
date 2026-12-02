/**
 * @fileoverview Root Next.js App Router layout configuring typography, metadata,
 * theme initialization before first paint, and paper texture backdrop.
 */

import { Analytics } from '@vercel/analytics/next';
import type { Metadata, Viewport } from 'next';
import { Newsreader, Plus_Jakarta_Sans } from 'next/font/google';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import { PrivacyProvider } from '@/components/privacy-context';
import { PwaInstallToast } from '@/components/pwa-install-toast';
import { ServiceWorkerRegistrar } from '@/components/service-worker-registrar';

import './globals.css';
import './primitives.css';

const newsreader = Newsreader({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-serif',
  display: 'swap',
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

/** Application metadata shared across all routes. */
export const metadata: Metadata = {
  title: 'Kith — Personal Relationship Journal',
  description:
    'A warm, mobile-first personal journal to remember the details that matter with your friends.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Kith',
  },
};

/** Responsive mobile-first viewport and theme-color configuration. */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#EAF4F4' },
    { media: '(prefers-color-scheme: dark)', color: '#121C18' },
  ],
};

/**
 * Inline script executed before hydration to avoid a flash of the wrong theme.
 */
const THEME_INIT_SCRIPT = `
(function () {
  try {
    var stored = window.localStorage.getItem('kith:theme');
    var theme = stored === 'light' || stored === 'dark' ? stored : 'system';
    var resolved = theme;
    if (theme === 'system') {
      resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', resolved);
  } catch (err) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
`;

/** Props for the root layout wrapper. */
export interface RootLayoutProps {
  children: ReactNode;
}

/**
 * Renders the root HTML shell for Kith with the per-request CSP nonce attached
 * to the inline theme-initialization script.
 */
export default async function RootLayout({
  children,
}: RootLayoutProps): Promise<ReactNode> {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const isVercelRuntime = process.env.VERCEL === '1';

  return (
    <html
      lang="en"
      className={`${newsreader.variable} ${plusJakartaSans.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      <body>
        <div className="paper-grain" aria-hidden="true" />
        <div className="app-root">
          <PrivacyProvider>{children}</PrivacyProvider>
          <PwaInstallToast />
          <ServiceWorkerRegistrar />
          {isVercelRuntime ? <Analytics /> : null}
        </div>
      </body>
    </html>
  );
}
