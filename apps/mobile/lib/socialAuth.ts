
import type { DynamicProviderHint } from './dynamicSession';
import { errMessage } from '../components/ui';

export const GOOGLE_UNAVAILABLE_MESSAGE =
  'Google sign-in isn’t available yet. Continue with email instead.';

export const GOOGLE_UNAVAILABLE_NO_EMAIL_MESSAGE =
  'Google sign-in isn’t available yet. Go back and sign in another way.';

export function isSocialAuthCancellation(error: unknown): boolean {
  const message = errMessage(error).toLowerCase();
  return message.includes('cancel') || message.includes('dismiss');
}

export function socialAuthErrorMessage(
  error: unknown,
  unavailableMessage: string = GOOGLE_UNAVAILABLE_MESSAGE,
): string | null {
  if (isSocialAuthCancellation(error)) return null;
  return unavailableMessage;
}

type VerifiedCredentialLike = { id?: unknown; format?: unknown; oauthProvider?: unknown };

function isGoogleOauth(credential: VerifiedCredentialLike): boolean {
  return String(credential.format) === 'oauth'
    && String(credential.oauthProvider) === 'google';
}

export function deriveProviderHint(
  credentials: readonly VerifiedCredentialLike[] | null | undefined,
  lastVerifiedCredentialId?: string | null,
): DynamicProviderHint | null {
  const list = credentials ?? [];
  if (lastVerifiedCredentialId) {
    const used = list.find((c) => c.id === lastVerifiedCredentialId);
    if (used) {
      const usedFormat = String(used.format);
      if (usedFormat === 'oauth') return isGoogleOauth(used) ? 'google' : null;
      if (usedFormat === 'email') return 'email_otp';
    }
  }
  if (list.some(isGoogleOauth)) return 'google';
  if (list.some((c) => String(c.format) === 'email')) return 'email_otp';
  return null;
}
