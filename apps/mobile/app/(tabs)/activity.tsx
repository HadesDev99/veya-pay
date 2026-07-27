import { useEffect, useMemo, useState } from 'react';
import {
  RefreshControl,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Svg, { Path } from 'react-native-svg';

import { useWallet } from '../../context/WalletProvider';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
  StatusPill,
  TransactionRow,
} from '../../components/design';
import {
  EmptyState,
  SkeletonRows,
} from '../../components/screens/activity-system/ActivitySystem';
import { colors, layout, radius, spacing, type StatusTone } from '../../theme';
import { ARCSCAN_TX_URL } from '../../circle';
import {
  fetchActivity,
  isActivityClaimExpired,
  formatActivityAmount,
  shortenAddress,
  type ActivityItem,
  type ActivityClaimStatus,
} from '../../lib/activity';
import { deriveNotifications, getReadIds } from '../../lib/notifications';
import { useNotificationPreferences } from '../../lib/notificationPreferences';
import { privateAmount, privateAlias, usePrivacyPreferences, type PrivacyPreferences } from '../../lib/privacy';

type ActivityFilter = 'all' | 'sent' | 'received';
type PreviewState = 'default' | 'preview' | 'empty' | 'error' | 'offline';
const DEV_PREVIEW_STATES = new Set<PreviewState>(['preview', 'empty', 'error', 'offline']);

const FILTERS = [
  { label: 'All', value: 'all' },
  { label: 'Sent', value: 'sent' },
  { label: 'Received', value: 'received' },
];

function ActivityFilterBar({ value, onChange }: { value: ActivityFilter; onChange: (value: ActivityFilter) => void }) {
  return (
    <View accessibilityRole="tablist" style={styles.filters}>
      {FILTERS.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            key={option.value}
            onPress={() => onChange(option.value as ActivityFilter)}
            style={({ pressed }) => [styles.filter, active && styles.filterActive, pressed && styles.pressed]}
          >
            <AppText style={active ? styles.filterTextActive : undefined} tone={active ? 'primary' : 'secondary'} variant="caption">
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function ActivityEmptyState({ title, message }: { title: string; message: string }) {
  return (
    <GlassCard style={styles.emptyCard}>
      <View style={styles.emptyIcon}><IconGlyph color={colors.textPrimary} name="info" size={24} /></View>
      <AppText style={styles.centerText} variant="section">{title}</AppText>
      <AppText style={styles.centerText} tone="secondary" variant="supporting">{message}</AppText>
    </GlassCard>
  );
}

function OfflineBanner() {
  return (
    <View accessibilityRole="alert" style={styles.offlineBanner}>
      <Svg height={18} viewBox="0 0 24 24" width={18}>
        <Path d="M2 8.82A15.91 15.91 0 0 1 5.5 7M20 8.82A15.91 15.91 0 0 0 15.5 7M5 12.55A11.94 11.94 0 0 1 8.5 11M19 12.55A11.94 11.94 0 0 0 17 11.5M8.5 16.29A7.94 7.94 0 0 1 12 15.5M2 2l20 20" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} />
      </Svg>
      <AppText style={styles.offlineText} variant="supporting">You’re offline. We couldn’t refresh your activity.</AppText>
    </View>
  );
}

function PreviewRows() {
  return (
    <>
      <PreviewActivityRow amount="−5.00 USDC" direction="send" status="Received" subtitle="@alice" title="To Alice" tone="success" />
      <PreviewActivityRow amount="−25.00 USDC" direction="send" status="Waiting for recipient" subtitle="Invitation sent" title="To a•••@example.com" tone="neutral" />
      <PreviewActivityRow amount="+25.00 USDC" direction="wallet" status="Refunded" subtitle="Back to your wallet" title="Refund received" tone="success" walletTone />
    </>
  );
}

function PreviewActivityRow({ title, subtitle, amount, status, tone, direction, walletTone = false }: {
  title: string;
  subtitle: string;
  amount: string;
  status: string;
  tone: StatusTone;
  direction: 'send' | 'wallet';
  walletTone?: boolean;
}) {
  return (
    <GlassCard style={styles.previewRow}>
      <View style={styles.previewSummary}>
        <View style={[styles.previewDirection, walletTone && styles.previewDirectionSuccess]}>
          <IconGlyph color={walletTone ? colors.successText : colors.textPrimary} name={direction} size={20} />
        </View>
        <View style={styles.previewCopy}>
          <AppText style={styles.previewTitle} variant="caption">{title}</AppText>
          <AppText tone="secondary" variant="micro">{subtitle}</AppText>
        </View>
        <AppText style={styles.previewAmount} variant="caption">{amount}</AppText>
      </View>
      <StatusPill label={status} tone={tone} />
    </GlassCard>
  );
}

const CLAIM_STATUS: Record<
  ActivityClaimStatus,
  { label: string; tone: StatusTone }
> = {
  awaiting_deposit: { label: 'Processing', tone: 'info' },
  pending: { label: 'Waiting for recipient', tone: 'neutral' },
  claimed: { label: 'Received', tone: 'success' },
  expired: { label: 'Ready to refund', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'success' },
};

function displayTitle(item: ActivityItem, hideSensitivePreviews: boolean): string {
  const alias = privateAlias(item.displayAlias, hideSensitivePreviews, 'recipient');
  if (item.kind === 'claim_sent') return item.status === 'refunded' ? 'Refund returned' : `To ${alias}`;
  if (item.kind === 'claim_received') return `From ${alias}`;
  if (item.kind === 'transfer_sent') return `To ${alias}`;
  return `From ${alias}`;
}

function isIncoming(item: ActivityItem): boolean {
  return item.kind === 'claim_received' || item.kind === 'transfer_received';
}

function statusFor(item: ActivityItem): { label: string; tone: StatusTone } {
  if (item.status) {
    if (item.canRefund && isActivityClaimExpired(item)) {
      return { label: 'Ready to refund', tone: 'warning' };
    }
    return CLAIM_STATUS[item.status];
  }
  return { label: 'Received', tone: 'success' };
}

function ActivityItemRow({
  item,
  privacy,
}: {
  item: ActivityItem;
  privacy: PrivacyPreferences;
}) {
  const status = statusFor(item);
  const incoming = isIncoming(item);
  const showRefund = item.canRefund && isActivityClaimExpired(item);
  const openDetail = () =>
    router.push({
      pathname: '/transaction/[id]',
      params: { id: item.id, kind: item.kind },
    });

  return (
    <TransactionRow
      amount={privateAmount(`${incoming ? '+' : '−'}${formatActivityAmount(item.amountAtomic)} USDC`, privacy.hideBalance)}
      direction={incoming ? 'receive' : 'send'}
      footer={
        showRefund && item.chainClaimId ? (
          <View style={styles.rowFooter}>
            <Button label="View details" onPress={openDetail} variant="secondary" />
            <Button
              label="Review refund"
              onPress={() =>
                router.push({
                  pathname: '/refund/[id]',
                  params: {
                    id: item.id,
                    chainClaimId: item.chainClaimId!,
                    amountAtomic: item.amountAtomic,
                  },
                })
              }
              variant="destructive"
            />
          </View>
        ) : undefined
      }
      onPress={showRefund ? undefined : openDetail}
      status={status.label}
      subtitle={
        privacy.hideSensitivePreviews
          ? undefined
          : item.counterpartyAddress
          ? shortenAddress(item.counterpartyAddress)
          : new Date(item.createdAt).toLocaleDateString()
      }
      title={displayTitle(item, privacy.hideSensitivePreviews)}
      tone={status.tone}
    />
  );
}

export default function ActivityScreen() {
  const wallet = useWallet();
  const { preferences: privacy } = usePrivacyPreferences();
  const { preferences: notificationPreferences } = useNotificationPreferences();
  const params = useLocalSearchParams<{ view?: string }>();
  const previewState: PreviewState = __DEV__ && DEV_PREVIEW_STATES.has(params.view as PreviewState)
    ? params.view as PreviewState
    : 'default';
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loadStatus, setLoadStatus] = useState<'loading' | 'idle'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [notifReadIds, setNotifReadIds] = useState<Set<string>>(new Set());

  const walletReady = wallet.status === 'ready' && Boolean(wallet.smartAccount);
  const sessionReady = wallet.sessionStatus === 'ready';

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true);
    else setLoadStatus('loading');
    setLoadError(null);
    try {
      setItems(await fetchActivity());
    } catch (error) {
      setLoadError('We couldn’t refresh your activity. No payment action was repeated.');
    } finally {
      if (isRefresh) setRefreshing(false);
      else setLoadStatus('idle');
    }
  }

  useEffect(() => {
    if (walletReady && sessionReady && previewState === 'default') void load();
    else setLoadStatus('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletReady, sessionReady, previewState]);

  const visibleItems = useMemo(
    () =>
      items.filter((item) =>
        filter === 'all' ? true : filter === 'received' ? isIncoming(item) : !isIncoming(item),
      ),
    [filter, items],
  );

  useEffect(() => {
    void getReadIds().then(setNotifReadIds);
  }, [items]);

  const unreadNotifications = useMemo(
    () => deriveNotifications(items, { preferences: notificationPreferences }).filter((item) => !notifReadIds.has(item.id)).length,
    [items, notifReadIds, notificationPreferences],
  );

  const explicitError = previewState === 'error' ? 'Activity could not be refreshed.' : loadError;
  const showOffline = previewState === 'offline';
  const showPreview = previewState === 'preview';
  const showEmpty = previewState === 'empty' || (!showPreview && loadStatus === 'idle' && !explicitError && items.length === 0);

  return (
    <AppScreen contentStyle={styles.screen} scroll={false} testID="activity-screen">
      <AppHeader
        leading={<View style={styles.avatar}><AppText variant="caption">{(wallet.sessionUser?.username?.slice(0, 2) ?? 'VP').toUpperCase()}</AppText></View>}
        title="Activity"
        trailing={
          <View>
            <IconButton
              icon="bell"
              label={unreadNotifications > 0 ? `Notifications, ${unreadNotifications} unread` : 'Notifications'}
              onPress={() => router.push('/notifications')}
            />
            {unreadNotifications > 0 ? (
              <View style={styles.notificationBadge}>
                <AppText style={styles.notificationBadgeText} variant="micro">{unreadNotifications > 9 ? '9+' : unreadNotifications}</AppText>
              </View>
            ) : null}
          </View>
        }
      />

      {showOffline ? (
        <>
          <OfflineBanner />
          <ActivityEmptyState message="Reconnect to refresh. Your saved activity is still here." title="Can’t refresh activity" />
          <View style={styles.flexSpacer} />
          <Button label="Retry" onPress={() => router.setParams({ view: 'default' })} variant="secondary" />
        </>
      ) : null}

      {!showOffline ? <ActivityFilterBar value={filter} onChange={setFilter} /> : null}

      {!showOffline && !showPreview && (!walletReady || !sessionReady) ? (
        <EmptyState
          action={
            walletReady && wallet.sessionStatus === 'error' ? (
              <Button label="Retry session" onPress={wallet.retrySessionExchange} variant="secondary" />
            ) : undefined
          }
          icon="wallet"
          message={
            !wallet.isAuthenticated
              ? 'Sign in from Home to load your verified activity.'
              : wallet.sessionStatus === 'error'
                ? 'Your secure session could not be restored. Try again.'
                : 'Preparing your wallet and secure session…'
          }
          title="Activity is not available yet"
        />
      ) : !showOffline ? (
        <ScrollView
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={refreshing} tintColor={colors.textSecondary} onRefresh={() => void load(true)} />
          }
          showsVerticalScrollIndicator={false}
        >
          {loadStatus === 'loading' ? <SkeletonRows /> : null}
          {showPreview ? <PreviewRows /> : null}
          {explicitError ? (
            <InlineAlert
              action={<Button label="Try again" onPress={() => void load()} variant="ghost" />}
              message={explicitError}
              title="Couldn’t load activity"
              tone="danger"
            />
          ) : null}
          {showEmpty ? (
            <EmptyState
              icon="activity"
              message="Send USDC to a username or email and it will appear here."
              title="No activity yet"
            />
          ) : null}
          {!showPreview && !explicitError && !showEmpty
            ? visibleItems.map((item) => (
                <ActivityItemRow
                  item={item}
                  key={`${item.kind}-${item.id}`}
                  privacy={privacy}
                />
              ))
            : null}
          {visibleItems.length === 0 && items.length > 0 ? (
            <AppText style={styles.filterEmpty} tone="secondary" variant="caption">
              No transactions match this filter.
            </AppText>
          ) : null}
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: layout.tabBarContentInset, gap: spacing[12] },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.actionSoft,
  },
  list: { paddingBottom: spacing[32], gap: spacing[12] },
  notificationBadge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 999, backgroundColor: colors.dangerSolid, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.canvas },
  notificationBadgeText: { color: colors.actionOnPrimary, fontFamily: 'PlusJakartaSans-Bold' },
  rowFooter: { gap: spacing[8] },
  filterEmpty: { padding: spacing[24], textAlign: 'center' },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  filters: { width: '100%', height: 40, flexDirection: 'row', alignItems: 'center', gap: spacing[8] },
  filter: {
    height: 36,
    flex: 1,
    paddingHorizontal: spacing[12],
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterActive: { backgroundColor: colors.actionPrimary, borderColor: colors.actionPrimary },
  filterTextActive: { color: colors.actionOnPrimary },
  pressed: { opacity: 0.76 },
  emptyCard: { height: 236, padding: spacing[24], alignItems: 'center', justifyContent: 'center', gap: spacing[12] },
  emptyIcon: { width: 64, height: 64, borderRadius: radius.pill, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  offlineBanner: { width: '100%', height: 56, padding: spacing[16], borderRadius: radius.control, backgroundColor: '#EFEFF5', flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  offlineText: { flex: 1, fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, lineHeight: 16 },
  previewRow: { height: 134 },
  previewSummary: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10 },
  previewDirection: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  previewDirectionSuccess: { backgroundColor: colors.successTint },
  previewCopy: { flex: 1, minWidth: 0, minHeight: 46, gap: 3 },
  previewTitle: { fontFamily: 'PlusJakartaSans-SemiBold' },
  previewAmount: { width: 88, textAlign: 'right', fontFamily: 'PlusJakartaSans-Bold', fontVariant: ['tabular-nums'] },
});
