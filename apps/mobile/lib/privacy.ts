import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';

const PRIVACY_PREFERENCES_KEY = 'veyapay.privacy.preferences';

export interface PrivacyPreferences {
  hideBalance: boolean;
  hideSensitivePreviews: boolean;
}

export const DEFAULT_PRIVACY_PREFERENCES: PrivacyPreferences = {
  hideBalance: false,
  hideSensitivePreviews: true,
};

export async function getPrivacyPreferences(): Promise<PrivacyPreferences> {
  const raw = await SecureStore.getItemAsync(PRIVACY_PREFERENCES_KEY);
  if (!raw) return DEFAULT_PRIVACY_PREFERENCES;
  try {
    const stored = JSON.parse(raw) as Partial<PrivacyPreferences>;
    return {
      hideBalance: stored.hideBalance === true,
      hideSensitivePreviews: stored.hideSensitivePreviews !== false,
    };
  } catch {
    return DEFAULT_PRIVACY_PREFERENCES;
  }
}

export async function savePrivacyPreferences(preferences: PrivacyPreferences): Promise<void> {
  await SecureStore.setItemAsync(PRIVACY_PREFERENCES_KEY, JSON.stringify(preferences));
}

export function usePrivacyPreferences() {
  const [preferences, setPreferences] = useState(DEFAULT_PRIVACY_PREFERENCES);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    void getPrivacyPreferences()
      .then((stored) => {
        if (!active) return;
        setPreferences(stored);
        setLoadError(null);
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Privacy settings could not be loaded. Default protection is active.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []));

  return { preferences, setPreferences, loading, loadError };
}

export function privateAmount(amount: string, hidden: boolean): string {
  return hidden ? '•••••• USDC' : amount;
}

export function privateAlias(alias: string | null | undefined, hidden: boolean, fallback = 'recipient'): string {
  if (hidden) return fallback;
  return alias ?? fallback;
}
