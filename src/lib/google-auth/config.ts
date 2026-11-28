/**
 * @fileoverview Server-side Google OAuth 2.0 configuration reader for optional
 * Google Drive (`drive.appdata`) multi-device synchronization.
 */

/** Specific Google Drive scope required by Kith (hidden app-private `appDataFolder` only). */
export const GOOGLE_DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
/** Minimal OAuth scopes: identity email + hidden Kith `appDataFolder` (`drive.appdata`). */
export const GOOGLE_DRIVE_SCOPES = `openid email ${GOOGLE_DRIVE_APPDATA_SCOPE}`;
/** Google API origin permitted in Content-Security-Policy `connect-src`. */
export const GOOGLE_API_ORIGIN = 'https://www.googleapis.com';
/** Minimum byte/character length required for `KITH_SESSION_SECRET`. */
export const MIN_SESSION_SECRET_LENGTH = 32;

/** Validated server-side Google OAuth + cookie-sealing credentials. */
export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
  /** Optional previous secret for zero-downtime cookie key rotation. */
  previousSessionSecret: string | null;
  /** Optional canonical public origin (e.g., `https://kith.example.com`). */
  appOrigin: string | null;
}

function parseOptionalOrigin(raw: string | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin === 'null' ? null : parsed.origin;
  } catch {
    return null;
  }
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
  const prevRaw = env.KITH_SESSION_SECRET_PREVIOUS?.trim() ?? '';
  const previousSessionSecret = prevRaw.length >= MIN_SESSION_SECRET_LENGTH ? prevRaw : null;
  const appOrigin = parseOptionalOrigin(env.KITH_APP_ORIGIN);
  return {
    clientId,
    clientSecret,
    sessionSecret,
    previousSessionSecret,
    appOrigin,
  };
}

/** Reports whether Google Drive OAuth sync is configured in the current environment. */
export function isGoogleOAuthConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getGoogleOAuthConfig(env) !== null;
}
