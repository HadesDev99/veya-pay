import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { ARCSCAN_TX_URL } from '../../circle';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  IconButton,
  IconGlyph,
  InlineAlert,
  StatusPill,
} from '../../components/design';
import { EmptyState, SkeletonRows } from '../../components/screens/activity-system/ActivitySystem';
import { colors, elevation, radius, spacing, statusColors, type StatusTone } from '../../theme';
import { useWallet } from '../../context/WalletProvider';
import {
  fetchActivity,
  formatActivityAmount,
  isActivityClaimExpired,
  shortenAddress,
  type ActivityItem,
} from '../../lib/activity';

type Preview = 'direct' | 'waiting' | 'claimed';

function itemTone(item: ActivityItem): StatusTone {
  if (item.status === 'claimed' || item.status === 'refunded' || !item.status) return 'success';
  if (isActivityClaimExpired(item)) return 'warning';
  if (item.status === 'awaiting_deposit') return 'info';
  return 'neutral';
}

function itemStatus(item: ActivityItem): string {
  if (!item.status) return 'Received';
  if (item.canRefund && isActivityClaimExpired(item)) return 'Ready to refund';
  return {
    awaiting_deposit: 'Processing',
    pending: 'Waiting for recipient',
    claimed: 'Received',
    expired: 'Ready to refund',
    refunded: 'Refunded',
  }[item.status];
}

function previewCopy(preview: Preview) {
  if (preview === 'waiting') {
    return {
      eyebrow: 'Waiting', amount: '25.00 USDC', supporting: 'Expires in 3 days',
      status: 'Waiting for recipient', tone: 'neutral' as StatusTone,
      recipient: 'a•••@example.com', detail: 'Invitation recipient', icon: 'mail' as const,
      title: 'Payment detail',
      timeline: [
        { title: 'Deposited', detail: 'Payment created on Arc', tone: 'info' as StatusTone },
        { title: 'Invitation sent', detail: 'You can resend the invitation', tone: 'info' as StatusTone },
        { title: 'Waiting', detail: 'They haven’t received it yet', tone: 'neutral' as StatusTone },
      ],
    };
  }
  if (preview === 'claimed') {
    return {
      eyebrow: 'Claimed', amount: '25.00 USDC', supporting: 'Your recipient received it',
      status: 'Claimed', tone: 'success' as StatusTone,
      recipient: 'a•••@example.com', detail: 'Invitation recipient', icon: 'mail' as const,
      title: 'Payment detail',
      timeline: [
        { title: 'Deposited', detail: 'Payment created on Arc', tone: 'success' as StatusTone },
        { title: 'Invitation sent', detail: 'Invitation delivered', tone: 'success' as StatusTone },
        { title: 'Received', detail: 'Payment received on Arc', tone: 'success' as StatusTone },
      ],
    };
  }
  return {
    eyebrow: 'Sent', amount: '5.00 USDC', supporting: 'Sent to @alice',
    status: 'Received', tone: 'success' as StatusTone,
    recipient: 'Alice Nguyen · @alice', detail: 'Verified recipient', icon: 'user' as const,
    title: 'Transfer detail',
    timeline: [
      { title: 'Submitted', detail: 'Sent to Arc for confirmation', tone: 'success' as StatusTone },
      { title: 'Confirmed on Arc', detail: '5.00 USDC reached @alice', tone: 'success' as StatusTone },
      { title: 'Added to activity', detail: 'Shown in your activity', tone: 'success' as StatusTone },
    ],
  };
}

function TransactionAmountSummary({
  amount,
  eyebrow,
  supporting,
  tone,
}: {
  amount: string;
  eyebrow: string;
  supporting: string;
  tone: StatusTone;
}) {
  return (
    <View style={[styles.amountSummary, { backgroundColor: tone === 'neutral' ? colors.actionSoft : statusColors[tone].tint }]}>
      <AppText style={{ color: colors.actionPrimary }} variant="overline">{eyebrow}</AppText>
      <AppText adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} variant="amount">{amount}</AppText>
      <AppText tone="secondary" variant="caption">{supporting}</AppText>
    </View>
  );
}

function TransactionRecipientChip({ label, detail, icon }: { label: string; detail: string; icon: 'mail' | 'user' }) {
  const initials = label.split('·')[0]?.trim().replace(/^@/, '').slice(0, 2).toUpperCase() || 'AL';
  return (
    <View style={styles.recipient}>
      <View style={styles.recipientAvatar}>
        {icon === 'mail' ? <IconGlyph name="mail" size={20} /> : <AppText style={styles.initials} variant="caption">{initials}</AppText>}
      </View>
      <View style={styles.recipientCopy}>
        <AppText numberOfLines={1} style={styles.recipientLabel} variant="caption">{label}</AppText>
        <AppText tone="secondary" variant="supporting">{detail}</AppText>
      </View>
      <IconGlyph name="check" size={20} />
    </View>
  );
}

function TransactionTimeline({ items }: { items: Array<{ title: string; detail?: string; tone?: StatusTone }> }) {
  return (
    <View style={styles.timelineCard}>
      {items.map((item, index) => {
        const tone = item.tone ?? 'neutral';
        const palette = statusColors[tone];
        return (
          <View key={`${item.title}-${index}`} style={styles.timelineItem}>
            <View style={[styles.timelineIcon, { backgroundColor: palette.tint }]}>
              <IconGlyph color={palette.text} name={tone === 'neutral' ? 'clock' : 'check'} size={16} />
            </View>
            <View style={styles.timelineCopy}>
              <AppText variant="caption">{item.title}</AppText>
              {item.detail ? <AppText tone="secondary" variant="supporting">{item.detail}</AppText> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export default function TransactionDetailScreen() {
  const params = useLocalSearchParams<{ id: string; preview?: string }>();
  const wallet = useWallet();
  const previewParam = __DEV__ ? params.preview : undefined;
  const [item, setItem] = useState<ActivityItem | null>(null);
  const [loading, setLoading] = useState(previewParam == null);
  const [error, setError] = useState<string | null>(null);
  const preview = (previewParam ?? 'direct') as Preview;
  const sample = useMemo(() => previewCopy(preview), [preview]);

  async function load() {
    if (previewParam) return;
    setLoading(true);
    setError(null);
    try {
      const activity = await fetchActivity();
      setItem(activity.find((entry) => entry.id === params.id) ?? null);
    } catch (cause) {
      setError('We couldn’t verify the current payment status. No payment action was repeated.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (previewParam || (wallet.status === 'ready' && wallet.sessionStatus === 'ready')) void load();
    else setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, previewParam, wallet.status, wallet.sessionStatus]);

  const incoming = item?.kind === 'claim_received' || item?.kind === 'transfer_received';
  const title = item ? (item.kind.includes('claim') ? 'Payment detail' : 'Transfer detail') : sample.title;
  const tone = item ? itemTone(item) : sample.tone;
  const status = item ? itemStatus(item) : sample.status;
  const amount = item ? `${formatActivityAmount(item.amountAtomic)} USDC` : sample.amount;
  const recipient = item?.displayAlias ?? (item?.counterpartyAddress ? shortenAddress(item.counterpartyAddress) : sample.recipient);

  return (
    <AppScreen contentStyle={styles.screen} scroll={false}>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title={title}
      />

      {loading ? <SkeletonRows count={3} /> : null}
      {error ? (
        <InlineAlert
          action={<Button label="Try again" onPress={() => void load()} variant="ghost" />}
          message={error}
          title="Couldn’t sync payment status"
          tone="danger"
        />
      ) : null}
      {!loading && !error && !item && !previewParam ? (
        <EmptyState
          action={<Button label="Back to Activity" onPress={() => router.replace('/(tabs)/activity')} variant="secondary" />}
          icon="activity"
          message="This transaction is unavailable or your secure session needs to be restored."
          title="Transaction not found"
        />
      ) : null}

      {(item || previewParam) ? (
        <>
          <TransactionAmountSummary
            amount={amount}
            eyebrow={item ? (incoming ? 'Received' : 'Sent') : sample.eyebrow}
            supporting={
              item
                ? item.expiresAt && item.status === 'pending'
                  ? `Expires ${new Date(item.expiresAt).toLocaleDateString()}`
                  : `${incoming ? 'From' : 'To'} ${recipient}`
                : sample.supporting
            }
            tone={tone}
          />
          <TransactionRecipientChip
            detail={item?.kind.includes('claim') ? 'Invitation recipient' : sample.detail}
            icon={item?.kind.includes('claim') ? 'mail' : sample.icon}
            label={recipient}
          />
          <StatusPill label={status} tone={tone} />
          <TransactionTimeline
            items={
                item
                  ? [
                      { title: 'Created', detail: new Date(item.createdAt).toLocaleString(), tone: 'info' },
                      item.status === 'refunded'
                        ? { title: 'Refunded', detail: 'Funds returned to the recorded sender', tone: 'success' }
                        : item.status === 'claimed' || !item.status
                          ? { title: 'Confirmed on Arc', detail: 'Transaction is final', tone: 'success' }
                          : { title: status, detail: 'Current authoritative payment state', tone },
                    ]
                  : sample.timeline
              }
          />
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: '/technical-details',
                params: item ? { id: item.id } : { preview: 'true' },
              })
            }
            style={({ pressed }) => [styles.technicalDetails, pressed && styles.pressed]}
          >
            <AppText variant="caption">Technical details</AppText>
            <IconGlyph color={colors.textPrimary} name="chevron" size={18} />
          </Pressable>
          <View style={styles.flexSpacer} />
          {previewParam ? (
            <Button
              label={preview === 'waiting' ? 'Resend invitation' : 'View on Arcscan'}
              onPress={() => undefined}
              variant="secondary"
            />
          ) : null}
          {item?.canRefund && item.chainClaimId && isActivityClaimExpired(item) ? (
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
          ) : null}
          {item?.txs.map((tx) => (
            <Button
              key={`${tx.label}-${tx.hash}`}
              label={`View ${tx.label} on Arcscan`}
              onPress={() => void Linking.openURL(ARCSCAN_TX_URL(tx.hash))}
              variant="secondary"
            />
          ))}
        </>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing[12] },
  amountSummary: { width: '100%', height: 138, padding: spacing[20], borderRadius: radius.card, gap: spacing[8] },
  recipient: {
    width: '100%',
    height: 76,
    paddingHorizontal: spacing[16],
    paddingVertical: spacing[12],
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[12],
    ...elevation.control,
  },
  recipientAvatar: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  recipientCopy: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', gap: 3 },
  recipientLabel: { fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 14 },
  initials: { fontFamily: 'PlusJakartaSans-Bold' },
  timelineCard: {
    width: '100%',
    height: 212,
    paddingHorizontal: spacing[20],
    paddingTop: spacing[24],
    paddingBottom: 22,
    gap: spacing[8],
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
    ...elevation.card,
  },
  timelineItem: { height: 50, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  timelineIcon: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  timelineCopy: { flex: 1, minWidth: 0, height: 44, justifyContent: 'center', gap: 2 },
  technicalDetails: {
    width: '100%',
    height: 68,
    paddingHorizontal: spacing[16],
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...elevation.control,
  },
  flexSpacer: { flex: 1, minHeight: spacing[20] },
  pressed: { opacity: 0.76 },
});
