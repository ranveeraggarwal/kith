/**
 * @fileoverview Server-side Google OAuth 2.0 configuration reader for optional
 * Google Drive (`drive.file`) multi-device synchronization.
 */

/** Minimal OAuth scopes: identity email + files created by Kith only (`drive.file`). */
export const GOOGLE_DRIVE_SCOPES = 'openid email https://www.googleapis.com/auth/drive.file';
/** Google API origin permitted in Content-Security-Policy `connect-src`. */
export const GOOGLE_API_ORIGIN = 'https://www.googleapis.com';
/** Minimum byte/character length required for `KITH_SESSION_SECRET`. */
export const MIN_SESSION_SECRET_LENGTH = 32;

/** Validated server-side Google OAuth + cookie-sealing credentials. */
export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
}

/**
 * Reads and validates server-side Google OAuth environment variables.
 * Returns `null` when Google Drive sync is not configured (allowing Kith
 * to run cleanly in local-only mode).
 */
export function getGoogleOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): GoogleOAuthConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  const sessionSecret = env.KITH_SESSION_SECRET?.trim() ?? '';
  if (
    clientId.length === 0 ||
    clientSecret.length === 0 ||
    sessionSecret.length < MIN_SESSION_SECRET_LENGTH
  ) {
    return null;
  }
  return { clientId, clientSecret, sessionSecret };
}

/** Reports whether Google Drive OAuth sync is configured in the current environment. */
export function isGoogleOAuthConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getGoogleOAuthConfig(env) !== null;
}
