import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconGlyph,
  IconButton,
  InlineAlert,
} from '../../components/design';
import { colors, elevation, radius, spacing } from '../../theme';

type RecoveryState = 'offline' | 'reconcile' | 'maintenance' | 'update';

const COPY: Record<RecoveryState, { title: string; eyebrow: string; message: string }> = {
  offline: {
    title: 'You’re offline',
    eyebrow: 'Connection paused',
    message: 'No payment action will be repeated. Reconnect, then refresh to check the authoritative state.',
  },
  reconcile: {
    title: 'Checking payment status',
    eyebrow: 'Recovery in progress',
    message: 'VeyaPay is comparing the local result with Arc before offering any retry.',
  },
  maintenance: {
    title: 'VeyaPay is under maintenance',
    eyebrow: 'Service temporarily unavailable',
    message: 'Your incoming link is preserved. Return when service is restored to continue safely.',
  },
  update: {
    title: 'Update required',
    eyebrow: 'A safer version is available',
    message: 'Update VeyaPay to continue. Your intended destination will resume after the update.',
  },
};

export default function RecoveryScreen() {
  const params = useLocalSearchParams<{ view?: string }>();
  const rawState = __DEV__ ? params.view : undefined;
  const normalizedState = rawState === 'reconciling' ? 'reconcile' : rawState;
  const state = normalizedState && normalizedState in COPY ? normalizedState as RecoveryState : null;

  if (!state) {
    return (
      <AppScreen contentStyle={styles.screenContent} scroll={false}>
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
          title="Payment status"
        />
        <GlassCard elevated>
          <AppText variant="display">No recovery in progress</AppText>
          <AppText tone="secondary">Open Activity to check the latest status and Arcscan proof for your real payments.</AppText>
        </GlassCard>
        <View style={styles.flexSpacer} />
        <Button label="Open activity" onPress={() => router.replace('/(tabs)/activity')} />
        <Button label="Get help" onPress={() => router.push('/help')} variant="ghost" />
      </AppScreen>
    );
  }

  const copy = COPY[state];

  return (
    <AppScreen contentStyle={styles.screenContent} scroll={false}>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title={state === 'reconcile' ? 'Payment status' : state === 'update' ? 'VeyaPay update' : 'Recovery'}
      />
      {state === 'reconcile' ? (
        <>
          <OfflineBanner />
          <View style={styles.recoveryHero}>
            <AppText variant="overline">Before we retry</AppText>
            <AppText variant="display">We’ll check your payment first</AppText>
            <AppText tone="secondary">5.00 USDC may already be on the way. We won’t send it twice.</AppText>
          </View>
          <RecoveryTimeline />
          <GuardCard
            message="Reconnect to check this payment—not start a new one."
            title="Your details are saved"
          />
          <View style={styles.flexSpacer} />
          <Button label="Check status" onPress={() => router.replace('/(tabs)/activity')} />
        </>
      ) : state === 'update' ? (
        <>
          <GlassCard elevated style={styles.updateHero}>
            <View style={styles.updateIcon}><SettingsGlyph /></View>
            <AppText numberOfLines={2} style={styles.centerText} variant="display">Update VeyaPay to continue</AppText>
            <AppText numberOfLines={2} style={styles.centerText} tone="secondary">We saved your payment invitation. It’ll reopen after the update.</AppText>
          </GlassCard>
          <GuardCard message="Updating won’t create or repeat a payment." title="Your payment is saved" neutral />
          <View style={styles.flexSpacer} />
          <Button label="Update VeyaPay" onPress={() => router.push('/help')} />
          <Button label="Try again" onPress={() => router.replace('/')} variant="ghost" />
        </>
      ) : (
        <>
          <InlineAlert message={copy.eyebrow} tone="info" />
          <GlassCard elevated>
            <AppText variant="display">{copy.title}</AppText>
            <AppText tone="secondary">{copy.message}</AppText>
          </GlassCard>
          <View style={{ flex: 1 }} />
          <Button label="Check again" onPress={() => router.replace('/(tabs)/activity')} />
          <Button label="Get help" onPress={() => router.push('/help')} variant="ghost" />
        </>
      )}
    </AppScreen>
  );
}

function OfflineBanner() {
  return (
    <View style={styles.offlineBanner}>
      <WifiOffGlyph />
      <AppText numberOfLines={2} style={styles.bannerText} variant="overline">You’re offline. We’ll check your payment before trying again.</AppText>
    </View>
  );
}

function RecoveryTimeline() {
  const items = [
    { title: 'Submitted earlier', detail: 'Your payment details are saved', tint: '#E6ECFA', icon: 'check' as const },
    { title: 'Checking your payment', detail: 'Reconnect to confirm its status', tint: colors.successTint, icon: 'check' as const },
    { title: 'Updating your activity', detail: 'We won’t send it twice', tint: '#FBEFD8', icon: 'refresh' as const },
  ];
  return (
    <GlassCard style={styles.timelineCard}>
      {items.map((item) => (
        <View key={item.title} style={styles.timelineRow}>
          <View style={[styles.timelineIcon, { backgroundColor: item.tint }]}>
            <IconGlyph name={item.icon} size={16} />
          </View>
          <View style={styles.timelineCopy}>
            <AppText style={styles.timelineTitle} variant="supporting">{item.title}</AppText>
            <AppText tone="secondary" variant="micro">{item.detail}</AppText>
          </View>
        </View>
      ))}
    </GlassCard>
  );
}

function GuardCard({ title, message, neutral = false }: { title: string; message: string; neutral?: boolean }) {
  return (
    <GlassCard style={styles.guardCard}>
      <View style={[styles.guardIcon, neutral && styles.guardIconNeutral]}>
        <IconGlyph name="shield" size={22} />
      </View>
      <View style={styles.guardCopy}>
        <AppText variant="body">{title}</AppText>
        <AppText numberOfLines={2} style={styles.guardMessage} tone="secondary" variant="caption">{message}</AppText>
      </View>
    </GlassCard>
  );
}

function WifiOffGlyph() {
  return (
    <Svg height={18} viewBox="0 0 24 24" width={18}>
      <Path d="M12.01 5.01A10.94 10.94 0 0 1 19 8.55M1.42 9A15.91 15.91 0 0 1 5 6.7M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01M2 2l20 20" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} />
    </Svg>
  );
}

function SettingsGlyph() {
  return (
    <Svg height={34} viewBox="0 0 24 24" width={34}>
      <Path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.09a2 2 0 0 1 1 1.73v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} />
      <Circle cx={12} cy={12} fill="none" r={3} stroke={colors.textPrimary} strokeWidth={2} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  screenContent: { gap: spacing[16] },
  offlineBanner: { height: 60, width: '100%', paddingHorizontal: spacing[16], paddingVertical: 14, borderRadius: radius.control, backgroundColor: '#EFEFF5', flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  bannerText: { flex: 1, flexShrink: 0, letterSpacing: 0, textTransform: 'none', fontFamily: 'PlusJakartaSans-SemiBold' },
  recoveryHero: { height: 152, gap: spacing[12] },
  timelineCard: { height: 212, paddingHorizontal: spacing[20], paddingVertical: spacing[24], gap: spacing[8], ...elevation.card },
  timelineRow: { height: 50, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  timelineIcon: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  timelineCopy: { flex: 1, minWidth: 0, height: 44, justifyContent: 'center', gap: 2 },
  timelineTitle: { fontFamily: 'PlusJakartaSans-SemiBold' },
  guardCard: { height: 94, flexDirection: 'row', alignItems: 'center', gap: spacing[12], ...elevation.card },
  guardIcon: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: '#E6ECFA', alignItems: 'center', justifyContent: 'center' },
  guardIconNeutral: { backgroundColor: colors.actionSoft },
  guardCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  guardMessage: { width: '100%', flexShrink: 0 },
  updateHero: { height: 260, padding: spacing[20], alignItems: 'center', gap: spacing[16] },
  updateIcon: { width: 76, height: 76, borderRadius: radius.card, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center', ...elevation.control },
  centerText: { textAlign: 'center', width: '100%', flexShrink: 0 },
  flexSpacer: { flex: 1 },
});
