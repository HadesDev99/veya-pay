import { Linking, StyleSheet, View } from 'react-native';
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
  IconGlyph,
  StatusPill,
  SuccessEmphasis,
} from '../../components/design';
import { ARCSCAN_TX_URL } from '../../circle';
import { formatActivityAmount } from '../../lib/activity';
import { colors, elevation, monoText, motion, radius, spacing } from '../../theme';

export default function RefundReceiptScreen() {
  const { txHash, amountAtomic, qaState: routeQaState } = useLocalSearchParams<{ txHash?: string; amountAtomic?: string; qaState?: string }>();
  const qaState = __DEV__ ? routeQaState : undefined;
  const router = useRouter();
  const amount = amountAtomic ? `${formatActivityAmount(amountAtomic)} USDC` : qaState ? '25.00 USDC' : 'USDC';
  const proofHash = txHash ?? (qaState ? '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef' : undefined);

  return (
    <AppScreen>
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.replace('/activity')} />} title="Refund complete" />
      <FadeSlideIn duration={motion.emphasis}>
      <GlassCard style={styles.receiptCard}>
        <SuccessEmphasis>
          <View style={styles.receiptIcon}><IconGlyph name="check" size={32} /></View>
        </SuccessEmphasis>
        <AppText style={styles.receiptTitle} variant="section">USDC refunded</AppText>
        <AppText adjustsFontSizeToFit numberOfLines={1} style={styles.receiptAmount} variant="balance">{amount}</AppText>
        <View style={styles.receiptPill}><StatusPill label="Refunded" tone="success" /></View>
        <View style={styles.summary}>
          <DetailRow label="To" value="Your sending wallet" />
          <DetailRow label="Network" value="Arc Testnet" />
          <DetailRow label="Status" value="Refunded" />
        </View>
        {proofHash ? (
          <Button label="View on Arcscan" onPress={() => Linking.openURL(ARCSCAN_TX_URL(proofHash as Hex))} style={styles.fullWidth} variant="secondary" />
        ) : null}
        <Button label="Done" onPress={() => router.replace('/activity')} style={styles.fullWidth} variant="ghost" />
      </GlassCard>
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
  receiptCard: { minHeight: 552, paddingHorizontal: 0, paddingTop: spacing[32], paddingBottom: spacing[16], gap: spacing[16], alignItems: 'center', overflow: 'hidden', backgroundColor: colors.surfaceCardStrong, ...elevation.hero },
  receiptIcon: { width: 72, height: 72, borderRadius: radius.pill, backgroundColor: colors.successTint, alignItems: 'center', justifyContent: 'center' },
  receiptTitle: { fontSize: 24, lineHeight: 30, textAlign: 'center' },
  receiptAmount: { fontSize: 38, lineHeight: 46, textAlign: 'center' },
  receiptPill: { width: '100%', alignItems: 'center' },
  summary: { minHeight: 118, width: '100%', padding: spacing[16], gap: 10, backgroundColor: colors.surfaceSunken },
  fullWidth: { width: '100%' },
  row: { minHeight: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[16] },
  value: { flex: 1, textAlign: 'right', fontFamily: 'PlusJakartaSans-SemiBold' },
});
