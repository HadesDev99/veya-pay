import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { AppHeader, AppScreen, AppText, Button, GlassCard, IconButton, IconGlyph, InlineAlert, SwitchControl, type IconName } from '../../components/design';
import { saveNotificationPreferences, useNotificationPreferences, type NotificationPreferences } from '../../lib/notificationPreferences';
import { colors, radius, spacing } from '../../theme';

function PreferenceRow({ icon, title, detail, value, onValueChange }: { icon: IconName; title: string; detail: string; value?: boolean; onValueChange?: (value: boolean) => void }) {
  const informational = value === undefined;
  return (
    <GlassCard style={[styles.preferenceRow, informational && styles.infoRow]}>
      <View style={styles.iconBadge}><IconGlyph name={icon} size={20} /></View>
      <View style={styles.flexCopy}>
        <AppText>{title}</AppText>
        <AppText tone="secondary" variant="caption">{detail}</AppText>
      </View>
      {value !== undefined && onValueChange ? <SwitchControl label={title} onValueChange={onValueChange} value={value} /> : null}
    </GlassCard>
  );
}

export default function NotificationSettingsScreen() {
  const router = useRouter();
  const { preferences, setPreferences, loading, loadError } = useNotificationPreferences();
  const [saving, setSaving] = useState<keyof NotificationPreferences | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const setPreference = (key: keyof NotificationPreferences) => async (value: boolean) => {
    if (saving || loading) return;
    const next = { ...preferences, [key]: value };
    setSaving(key);
    setSaveError(null);
    try {
      await saveNotificationPreferences(next);
      setPreferences(next);
    } catch {
      setSaveError('We couldn’t save that preference. Your previous setting is still active.');
    } finally {
      setSaving(null);
    }
  };
  return (
    <AppScreen testID="notification-settings">
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Notifications" />
      <View style={styles.heroCopy}>
        <AppText variant="overline">Preferences</AppText>
        <AppText variant="display">Choose your alerts</AppText>
        <AppText tone="secondary">These preferences filter the in-app Notification Center.</AppText>
      </View>
      {loadError || saveError ? <InlineAlert message={saveError ?? loadError ?? ''} title="Notification preferences" tone="warning" /> : null}
      <PreferenceRow detail="Sent, received, and claimed" icon="bell" onValueChange={(value) => void setPreference('paymentUpdates')(value)} title="Payment updates" value={preferences.paymentUpdates} />
      <PreferenceRow detail="Alerts before expiry and when a refund is ready." icon="clock" onValueChange={(value) => void setPreference('expiryAndRefunds')(value)} title="Expiry and refunds" value={preferences.expiryAndRefunds} />
      <PreferenceRow detail="Security alerts are not available in this build." icon="shield" title="Security alerts unavailable" />
      <PreferenceRow detail="Product announcements are not available in this build." icon="info" title="Product updates unavailable" />
      <View style={styles.flexSpacer} />
      <Button label="Done" onPress={() => router.back()} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  flexCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  heroCopy: { gap: spacing[12] },
  iconBadge: { width: 40, height: 40, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  preferenceRow: { height: 72, flexDirection: 'row', alignItems: 'center', gap: spacing[12], paddingHorizontal: spacing[12], paddingVertical: 0, overflow: 'hidden' },
  infoRow: { height: 82 },
});
