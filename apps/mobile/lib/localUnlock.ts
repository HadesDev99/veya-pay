import * as LocalAuthentication from 'expo-local-authentication';

export const LOCAL_UNLOCK_BACKGROUND_MS = 60_000;

export type LocalUnlockOutcome = 'unlocked' | 'cancelled' | 'unavailable';

const UNAVAILABLE_ERRORS = new Set<LocalAuthentication.LocalAuthenticationError>([
  'lockout',
  'not_available',
  'not_enrolled',
  'passcode_not_set',
]);

export function shouldRelockAfterBackground(
  backgroundedAt: number | null,
  resumedAt: number,
): boolean {
  return backgroundedAt !== null
    && resumedAt - backgroundedAt >= LOCAL_UNLOCK_BACKGROUND_MS;
}

export async function authenticateLocalUnlock(): Promise<LocalUnlockOutcome> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock VeyaPay to continue',
      promptSubtitle: 'Protect your balance and activity',
      promptDescription: 'Use your device authentication to unlock VeyaPay.',
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use device passcode',
      disableDeviceFallback: false,
      biometricsSecurityLevel: 'strong',
      requireConfirmation: true,
    });

    if (result.success) return 'unlocked';
    return UNAVAILABLE_ERRORS.has(result.error) ? 'unavailable' : 'cancelled';
  } catch {
    return 'unavailable';
  }
}

export async function isLocalUnlockAvailable(): Promise<boolean> {
  try {
    return await LocalAuthentication.getEnrolledLevelAsync()
      !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return false;
  }
}
