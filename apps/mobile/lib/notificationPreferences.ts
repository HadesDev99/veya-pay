import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';

const NOTIFICATION_PREFERENCES_KEY = 'veyapay.notifications.preferences';

export interface NotificationPreferences {
  paymentUpdates: boolean;
  expiryAndRefunds: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  paymentUpdates: true,
  expiryAndRefunds: true,
};

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const raw = await SecureStore.getItemAsync(NOTIFICATION_PREFERENCES_KEY);
  if (!raw) return DEFAULT_NOTIFICATION_PREFERENCES;
  try {
    const stored = JSON.parse(raw) as Partial<NotificationPreferences>;
    return {
      paymentUpdates: stored.paymentUpdates !== false,
      expiryAndRefunds: stored.expiryAndRefunds !== false,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

export async function saveNotificationPreferences(preferences: NotificationPreferences): Promise<void> {
  await SecureStore.setItemAsync(NOTIFICATION_PREFERENCES_KEY, JSON.stringify(preferences));
}

export function useNotificationPreferences() {
  const [preferences, setPreferences] = useState(DEFAULT_NOTIFICATION_PREFERENCES);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    void getNotificationPreferences()
      .then((stored) => {
        if (!active) return;
        setPreferences(stored);
        setLoadError(null);
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Notification preferences could not be loaded. All payment alerts remain visible.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []));

  return { preferences, setPreferences, loading, loadError };
}
