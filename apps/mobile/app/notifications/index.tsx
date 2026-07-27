import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
  type IconName,
} from '../../components/design';
import { colors, radius, spacing } from '../../theme';
import { useWallet } from '../../context/WalletProvider';
import { fetchActivity } from '../../lib/activity';
import { deriveNotifications, getReadIds, markAllRead, markRead, type NotificationItem } from '../../lib/notifications';
import { useNotificationPreferences } from '../../lib/notificationPreferences';
import { usePrivacyPreferences } from '../../lib/privacy';

type NotificationRowData = { id: string; title: string; message: string; icon: IconName };

function NotificationRow({ item, unread, onPress }: { item: NotificationRowData; unread?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      <GlassCard style={[styles.notification, unread && styles.unread]}>
        {unread ? <View accessibilityLabel="Unread" style={styles.unreadDot} /> : null}
        <View style={styles.iconBox}><IconGlyph name={item.icon} size={22} /></View>
        <View style={styles.copy}>
          <AppText numberOfLines={1} style={styles.rowTitle} variant="body">{item.title}</AppText>
          <AppText numberOfLines={2} style={styles.rowMessage} tone="secondary" variant="caption">{item.message}</AppText>
        </View>
        <IconGlyph color={colors.textPrimary} name="chevron" size={18} />
      </GlassCard>
    </Pressable>
  );
}

function EmptyNotificationState({ error = false, message }: { error?: boolean; message?: string }) {
  return (
    <GlassCard style={styles.emptyCard}>
      <View style={styles.emptyIcon}><IconGlyph name={error ? 'info' : 'mail'} size={24} /></View>
      <AppText style={styles.centerText} variant="section">{error ? 'Couldn’t refresh' : 'No notifications yet'}</AppText>
      <AppText style={styles.centerText} tone="secondary" variant="supporting">
        {message ?? (error ? 'Your saved notifications are still here.' : 'Payment updates will appear here.')}
      </AppText>
    </GlassCard>
  );
}

function SkeletonRows() {
  return (
    <View accessibilityLabel="Loading" style={styles.skeletonList}>
      {[0, 1, 2].map((index) => (
        <GlassCard key={index} style={styles.skeletonRow}>
          <View style={styles.skeletonCircle} />
          <View style={styles.skeletonCopy}>
            <View style={styles.skeletonLong} />
            <View style={styles.skeletonShort} />
          </View>
        </GlassCard>
      ))}
    </View>
  );
}

// ─── Real data — GET /api/activity suy ra thông báo (xem lib/notifications.ts).
// Không có bảng Notification riêng: quyết định 2026-07-26 để tránh schema
// change chưa duyệt. Trạng thái đã-đọc lưu local qua expo-secure-store.

function LiveNotifications() {
  const wallet = useWallet();
  const { preferences: privacy } = usePrivacyPreferences();
  const { preferences: notificationPreferences } = useNotificationPreferences();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [loadStatus, setLoadStatus] = useState<'loading' | 'idle'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const walletReady = wallet.status === 'ready' && Boolean(wallet.smartAccount);
  const sessionReady = wallet.sessionStatus === 'ready';

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true);
    else setLoadStatus('loading');
    setLoadError(null);
    try {
      const [activity, read] = await Promise.all([fetchActivity(), getReadIds()]);
      setItems(deriveNotifications(activity, { privacy, preferences: notificationPreferences }));
      setReadIds(read);
    } catch {
      setLoadError('We couldn’t refresh notifications. No payment action was repeated.');
    } finally {
      if (isRefresh) setRefreshing(false);
      else setLoadStatus('idle');
    }
  }

  useEffect(() => {
    if (walletReady && sessionReady) void load();
    else setLoadStatus('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletReady, sessionReady, privacy.hideBalance, privacy.hideSensitivePreviews, notificationPreferences.paymentUpdates, notificationPreferences.expiryAndRefunds]);

  async function open(item: NotificationItem) {
    setReadIds((current) => {
      const next = new Set(current);
      next.add(item.id);
      return next;
    });
    void markRead(readIds, item.id);
    router.push(item.route);
  }

  async function markAll() {
    const next = await markAllRead(readIds, items.map((item) => item.id));
    setReadIds(next);
  }

  const unreadCount = items.filter((item) => !readIds.has(item.id)).length;

  return (
    <AppScreen contentStyle={styles.screen} scroll={false} testID="notifications-screen">
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Notifications" />

      {!walletReady || !sessionReady ? (
        <View style={styles.centerState}>
          <EmptyNotificationState
            message={
              !wallet.isAuthenticated
                ? 'Sign in from Home to load your notifications.'
                : wallet.sessionStatus === 'error'
                  ? 'Your secure session could not be restored.'
                  : 'Preparing your wallet and secure session…'
            }
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl onRefresh={() => void load(true)} refreshing={refreshing} tintColor={colors.textSecondary} />}
          showsVerticalScrollIndicator={false}
        >
          {loadStatus === 'loading' ? <SkeletonRows /> : null}
          {loadError ? (
            <InlineAlert
              action={<Button label="Try again" onPress={() => void load()} variant="ghost" />}
              message={loadError}
              title="Couldn’t load notifications"
              tone="danger"
            />
          ) : null}
          {loadStatus === 'idle' && !loadError && items.length === 0 ? <EmptyNotificationState /> : null}
          {loadStatus === 'idle' && !loadError && items.length > 0 ? (
            <>
              {items.map((item) => (
                <NotificationRow item={item} key={item.id} onPress={() => void open(item)} unread={!readIds.has(item.id)} />
              ))}
              <Button disabled={unreadCount === 0} label="Mark all as read" onPress={() => void markAll()} variant="ghost" />
            </>
          ) : null}
        </ScrollView>
      )}
    </AppScreen>
  );
}

// ─── Dev-only design QA preview — mọi state trong FIGMA_DESIGN_RULES.md phải
// xem được qua ?view=..., tách khỏi luồng thật ở trên. KHÔNG chạy khi !__DEV__.

type PreviewState = 'empty' | 'preview' | 'unread-mixed' | 'action-required' | 'error' | 'loading' | 'offline';

const POPULATED: NotificationRowData[] = [
  { id: 'refund-ready', title: '25.00 USDC ready to refund', message: 'Payment to a•••@example.com expired.', icon: 'alert' },
  { id: 'payment-received', title: '5.00 USDC reached @alice', message: 'Your transfer is complete.', icon: 'check' },
  { id: 'invitation-sent', title: 'Invitation sent', message: 'We’ll let you know when it’s received.', icon: 'mail' },
];

const UNREAD_MIXED: NotificationRowData[] = [
  { id: 'payment-waiting', title: '25.00 USDC is waiting for you', message: 'Open the payment to receive it', icon: 'mail' },
  { id: 'expires-tomorrow', title: 'Payment expires tomorrow', message: '25.00 USDC is still waiting', icon: 'alert' },
  { id: 'email-verified', title: 'Your email is verified', message: 'Your profile is ready', icon: 'mail' },
];

const ACTION_REQUIRED: NotificationRowData[] = [
  { id: 'delivery-failed', title: 'Invitation couldn’t be delivered', message: 'Your payment is still waiting', icon: 'alert' },
  { id: 'expires-tomorrow', title: 'Payment expires tomorrow', message: '25.00 USDC is still waiting', icon: 'alert' },
  { id: 'update-required', title: 'Payment needs an update', message: 'Check its latest status', icon: 'alert' },
];

function PreviewNotifications({ state }: { state: PreviewState }) {
  const source = state === 'unread-mixed' ? UNREAD_MIXED : state === 'action-required' ? ACTION_REQUIRED : POPULATED;
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const unreadIds = state === 'unread-mixed' || state === 'action-required' ? source.filter((_, index) => state === 'action-required' || index < 2).map((item) => item.id) : [];
  const unreadCount = unreadIds.filter((id) => !readIds.has(id)).length;

  const open = (item: NotificationRowData) => setReadIds((current) => new Set([...current, item.id]));
  const row = (item: NotificationRowData) => (
    <NotificationRow item={item} key={item.id} onPress={() => open(item)} unread={unreadIds.includes(item.id) && !readIds.has(item.id)} />
  );

  return (
    <AppScreen contentStyle={styles.screen} scroll={false}>
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Notifications" />

      {state === 'loading' ? <SkeletonRows /> : null}
      {state === 'error' ? (
        <>
          <InlineAlert message="Check your connection and try again." tone="info" />
          <EmptyNotificationState error />
          <View style={styles.flexSpacer} />
          <Button label="Retry" onPress={() => router.setParams({ view: 'empty' })} variant="secondary" />
        </>
      ) : null}
      {state === 'empty' ? <View style={styles.centerState}><EmptyNotificationState /></View> : null}

      {state === 'preview' ? (
        <>
          {row(POPULATED[0])}
          <Button label="Review refund" onPress={() => router.push('/transaction/preview?preview=waiting')} />
          <AppText tone="secondary" variant="overline">Earlier</AppText>
          {row(POPULATED[1])}
          {row(POPULATED[2])}
          <View style={styles.flexSpacer} />
          <Button label="Mark all as read" onPress={() => setReadIds(new Set(POPULATED.map((item) => item.id)))} variant="ghost" />
        </>
      ) : null}

      {state === 'unread-mixed' || state === 'action-required' ? (
        <>
          <AppText tone="secondary" variant="overline">{state === 'action-required' ? 'Needs attention' : 'Recent'}</AppText>
          {row(source[0])}
          <Button label={state === 'action-required' ? 'Resend invitation' : 'View payment'} onPress={() => open(source[0])} />
          <AppText tone="secondary" variant="overline">Earlier</AppText>
          {row(source[1])}
          {row(source[2])}
          <View style={styles.flexSpacer} />
          <Button disabled={unreadCount === 0} label="Mark all as read" onPress={() => setReadIds(new Set(source.map((item) => item.id)))} variant="ghost" />
        </>
      ) : null}

      {state === 'offline' ? (
        <>
          <InlineAlert message="You’re offline. Showing saved notifications." tone="info" />
          {row(POPULATED[0])}
          <AppText tone="secondary" variant="overline">Earlier</AppText>
          {row(POPULATED[1])}
          {row(POPULATED[2])}
          <View style={styles.flexSpacer} />
          <Button label="Try again" onPress={() => router.setParams({ view: 'preview' })} variant="ghost" />
        </>
      ) : null}
    </AppScreen>
  );
}

const PREVIEW_STATES = new Set<string>(['empty', 'preview', 'unread-mixed', 'action-required', 'error', 'loading', 'offline']);

export default function NotificationsScreen() {
  const params = useLocalSearchParams<{ view?: string }>();
  const devPreview = __DEV__ && params.view && PREVIEW_STATES.has(params.view) ? (params.view as PreviewState) : null;
  if (devPreview) return <PreviewNotifications state={devPreview} />;
  return <LiveNotifications />;
}

const styles = StyleSheet.create({
  screen: { gap: spacing[12] },
  pressed: { opacity: 0.72 },
  flexSpacer: { flex: 1, minHeight: spacing[12] },
  centerState: { flex: 1, justifyContent: 'center' },
  list: { gap: spacing[12], flexGrow: 1 },
  notification: { height: 84, minHeight: 84, padding: spacing[12], flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  unread: { backgroundColor: colors.surfaceCardStrong },
  unreadDot: { position: 'absolute', left: 8, top: 8, width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.actionPrimary },
  iconBox: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0, justifyContent: 'center', gap: spacing[4] },
  rowTitle: { fontFamily: 'PlusJakartaSans-SemiBold' },
  rowMessage: { flexShrink: 0 },
  emptyCard: { height: 236, padding: spacing[24], alignItems: 'center', justifyContent: 'center', gap: spacing[12] },
  emptyIcon: { width: 64, height: 64, borderRadius: radius.pill, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  skeletonList: { gap: spacing[12] },
  skeletonRow: { height: 88, minHeight: 88, paddingHorizontal: spacing[16], flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  skeletonCircle: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.surfaceSunken },
  skeletonCopy: { width: 190, height: 44, justifyContent: 'center', gap: spacing[8] },
  skeletonLong: { width: 160, height: 16, borderRadius: 6, backgroundColor: colors.surfaceSunken },
  skeletonShort: { width: 110, height: 12, borderRadius: 6, backgroundColor: colors.surfaceSunken },
});
