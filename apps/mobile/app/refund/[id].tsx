import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { Hex } from 'viem';

import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  FadeSlideIn,
  GlassCard,
  IconButton,
  InlineAlert,
} from '../../components/design';
import { useWallet } from '../../context/WalletProvider';
import {
  formatActivityAmount,
  reconcileRefund,
  refundExpiredClaim,
  refundViaBackend,
} from '../../lib/activity';
import { colors, elevation, monoText, motion, radius, spacing } from '../../theme';

const BACKEND_SIGNER_REFUND = process.env.EXPO_PUBLIC_BACKEND_SIGNER_REFUND === '1';

function networkFeeLabel(qaState: string | undefined) {
  if (qaState === 'refund-fee-sponsored') return '0.0 USDC';
  if (qaState === 'refund-fee-charged') return '0.01 USDC';
  return 'Calculated at submission';
}

export default function RefundConfirmationScreen() {
  const { id, chainClaimId, amountAtomic, qaState: routeQaState } = useLocalSearchParams<{
    id?: string;
    chainClaimId?: string;
    amountAtomic?: string;
    qaState?: string;
  }>();
  const qaState = __DEV__ ? routeQaState : undefined;
  const router = useRouter();
  const wallet = useWallet();
  const actionLock = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = amountAtomic ? `${formatActivityAmount(amountAtomic)} USDC` : qaState ? '25.00 USDC' : 'USDC payment';
  const canSubmit = Boolean(qaState || (id && chainClaimId && wallet.smartAccount));
  const networkFee = networkFeeLabel(qaState);

  async function handleRefund() {
    if (!id || !chainClaimId || !wallet.smartAccount || actionLock.current) return;
    actionLock.current = true;
    setLoading(true);
    setError(null);
    try {
      let finalHash: Hex;

      if (BACKEND_SIGNER_REFUND) {
        if (!amountAtomic) {
          throw new Error('This payment is missing its amount. Reopen it from Activity.');
        }
        finalHash = await refundViaBackend(id, {
          senderAddress: wallet.smartAccount.address,
          amountAtomic,
        });
      } else {
        let hash: Hex | null = null;
        try {
          hash = await refundExpiredClaim({
            account: wallet.smartAccount,
            chainClaimId: chainClaimId as Hex,
          });
        } catch (submitError) {
          const reconciled = await reconcileRefund(id, null);
          if (!reconciled.refundTxHash) throw submitError;
          hash = reconciled.refundTxHash;
        }
        const reconciled = await reconcileRefund(id, hash);
        const resolved = reconciled.refundTxHash ?? hash;
        if (!resolved) throw new Error('The refund is still reconciling. Try again shortly.');
        finalHash = resolved;
      }

      router.replace({
        pathname: '/refund/receipt',
        params: { txHash: finalHash, amountAtomic: amountAtomic ?? '' },
      });
    } catch (err) {
      setError(
        BACKEND_SIGNER_REFUND && err instanceof Error && err.message
          ? err.message
          : 'The refund could not be confirmed. We will check the payment state again when you retry.',
      );
    } finally {
      actionLock.current = false;
      setLoading(false);
    }
  }

  return (
    <AppScreen contentStyle={styles.screen} scroll={false}>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title="Refund payment"
      />
      <View style={styles.hero}>
        <AppText variant="overline">Expired payment</AppText>
        <AppText variant="display">Ready to refund</AppText>
        <AppText tone="secondary">
          This expired payment can now return to the wallet it was sent from.
        </AppText>
      </View>
      <View style={styles.flex} />
      {}
      <FadeSlideIn distance={16} duration={motion.emphasis}>
      <View style={styles.sheet}>
        <View style={styles.sheetHandle} />
        <AppText style={styles.sheetTitle}>Refund {amount}?</AppText>
        <GlassCard style={styles.summary}>
          <DetailRow label="Network" value="Arc Testnet" />
          <DetailRow label="Network fee" value={networkFee} />
        </GlassCard>
        <AppText style={styles.dangerNote} tone="danger">
          Only this expired payment will be refunded.
        </AppText>
        {error ? <InlineAlert message={error} tone="danger" /> : null}
        <Button
          disabled={!canSubmit}
          label={`Refund ${amount}`}
          loading={loading}
          onPress={handleRefund}
          variant="destructive"
        />
        <Button label="Cancel" onPress={() => router.back()} variant="ghost" />
      </View>
      </FadeSlideIn>
    </AppScreen>
  );
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.row}>
      <AppText tone="secondary" variant="supporting">{label}</AppText>
      <AppText numberOfLines={2} style={[styles.value, mono && monoText]} variant="supporting">{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: spacing[16] },
  flex: { flex: 1 },
  hero: { gap: spacing[12], paddingHorizontal: spacing[20] },
  sheet: { height: 358, flexShrink: 0, paddingHorizontal: spacing[20], paddingTop: spacing[32], paddingBottom: 10, gap: spacing[16], borderRadius: radius.sheet, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceCardStrong, ...elevation.hero },
  sheetHandle: { position: 'absolute', top: 12, alignSelf: 'center', width: 44, height: 4, borderRadius: radius.pill, backgroundColor: colors.neutralSolid, opacity: 0.25 },
  sheetTitle: { fontFamily: 'PlusJakartaSans-Bold', fontSize: 22, lineHeight: 28 },
  dangerNote: { fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, lineHeight: 16 },
  summary: { minHeight: 104, padding: 14, gap: 10, backgroundColor: colors.surfaceSunken, borderWidth: 0 },
  row: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[16] },
  value: { flex: 1, textAlign: 'right' },
});
