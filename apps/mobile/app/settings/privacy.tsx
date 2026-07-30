import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { AppHeader, AppScreen, AppText, Button, GlassCard, IconButton, IconGlyph, InlineAlert, SwitchControl, type IconName } from '../../components/design';
import { savePrivacyPreferences, usePrivacyPreferences, type PrivacyPreferences } from '../../lib/privacy';
import { isLocalUnlockAvailable } from '../../lib/localUnlock';
import { colors, radius, spacing } from '../../theme';

function ProtectionRow({ icon, title, detail, value, onValueChange }: { icon: IconName; title: string; detail: string; value?: boolean; onValueChange?: (value: boolean) => void }) {
  const informational = value === undefined;
  return (
    <GlassCard style={[styles.protectionRow, informational && styles.infoRow]}>
      <View style={[styles.iconBadge, informational && styles.infoIconBadge]}><IconGlyph name={icon} size={informational ? 22 : 20} /></View>
      <View style={styles.flexCopy}>
        <AppText>{title}</AppText>
        <AppText tone="secondary" variant="caption">{detail}</AppText>
      </View>
      {value !== undefined && onValueChange ? <SwitchControl label={title} onValueChange={onValueChange} value={value} /> : null}
    </GlassCard>
  );
}

export default function PrivacySettingsScreen() {
  const router = useRouter();
  const { preferences, setPreferences, loading, loadError } = usePrivacyPreferences();
  const [saving, setSaving] = useState<keyof PrivacyPreferences | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deviceUnlockAvailable, setDeviceUnlockAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    void isLocalUnlockAvailable().then((available) => {
      if (active) setDeviceUnlockAvailable(available);
    });
    return () => {
      active = false;
    };
  }, []);

  const setControl = (key: keyof PrivacyPreferences) => async (value: boolean) => {
    if (saving || loading) return;
    const next = { ...preferences, [key]: value };
    setSaving(key);
    setSaveError(null);
    try {
      await savePrivacyPreferences(next);
      setPreferences(next);
    } catch {
      setSaveError('We couldn’t save that setting. Your previous preference is still active.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <AppScreen testID="privacy-settings">
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Privacy & security" />
      <View style={styles.heroCopy}>
        <AppText variant="overline">Controls</AppText>
        <AppText variant="display">Protect sensitive details</AppText>
        <AppText tone="secondary">Saved settings apply across Home, Activity, and notifications.</AppText>
      </View>
      {loadError || saveError ? <InlineAlert message={saveError ?? loadError ?? ''} title="Privacy settings" tone="warning" /> : null}
      <ProtectionRow detail="Mask amounts across Home, Activity, and notifications" icon="eye" onValueChange={(value) => void setControl('hideBalance')(value)} title="Hide balance" value={preferences.hideBalance} />
      <ProtectionRow detail="Hide recipient details in activity and notification previews" icon="shield" onValueChange={(value) => void setControl('hideSensitivePreviews')(value)} title="Hide sensitive previews" value={preferences.hideSensitivePreviews} />
      <ProtectionRow
        detail={deviceUnlockAvailable === null
          ? 'Checking Face ID, fingerprint, and device passcode availability.'
          : deviceUnlockAvailable
            ? 'Face ID, fingerprint, or device passcode protects your balance and activity.'
            : 'Set up Face ID, fingerprint, or a device passcode to protect VeyaPay.'}
        icon="user"
        title={deviceUnlockAvailable === null
          ? 'Checking device unlock'
          : deviceUnlockAvailable
            ? 'Device unlock enabled'
            : 'Device unlock unavailable'}
      />
      <ProtectionRow detail="To add or remove a sign-in method, sign in again." icon="shield" title="Confirm it’s you" />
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
  protectionRow: { height: 72, flexDirection: 'row', alignItems: 'center', gap: spacing[12], paddingHorizontal: spacing[12], paddingVertical: 0, overflow: 'hidden' },
  infoRow: { height: 94, padding: spacing[16] },
  infoIconBadge: { width: 44, height: 44 },
});
