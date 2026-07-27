import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { ARCSCAN_TX_URL } from '../circle';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconGlyph,
  IconButton,
  InlineAlert,
} from '../components/design';
import { DetailRow, EmptyState, SkeletonRows } from '../components/screens/activity-system/ActivitySystem';
import { fetchActivity, shortenAddress, type ActivityItem } from '../lib/activity';
import { elevation, radius, spacing } from '../theme';

export default function TechnicalDetailsScreen() {
  const params = useLocalSearchParams<{ id?: string; preview?: string; qaState?: string }>();
  const showPreview = __DEV__ && (Boolean(params.preview) || params.qaState === 'technical-preview');
  const [item, setItem] = useState<ActivityItem | null>(null);
  const [loading, setLoading] = useState(Boolean(params.id));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params.id) return;
    setLoading(true);
    setError(null);
    void fetchActivity()
      .then((activity) => setItem(activity.find((entry) => entry.id === params.id) ?? null))
      .catch(() => setError('We couldn’t load privacy-safe proof details. Try again from the payment detail.'))
      .finally(() => setLoading(false));
  }, [params.id]);

  return (
    <AppScreen contentStyle={styles.screenContent} scroll={!showPreview}>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title="Technical details"
      />
      <View style={styles.hero}>
        <AppText variant="overline">Arc Testnet details</AppText>
        <AppText variant="display">Technical details</AppText>
        <AppText tone="secondary">Verified transaction details appear here when available.</AppText>
      </View>
      {loading ? <SkeletonRows count={2} /> : null}
      {error ? <InlineAlert message={error} title="Couldn’t load proof" tone="danger" /> : null}
      {showPreview ? (
        <>
          <GlassCard style={styles.technicalCard}>
            <View style={styles.disclosureHeading}>
              <AppText style={styles.disclosureTitle} variant="caption">Technical details</AppText>
              <View style={styles.expandedChevron}>
                <IconGlyph name="chevron" size={18} />
              </View>
            </View>
            <PreviewDetailRow label="Network" value="Arc Testnet" />
            <PreviewDetailRow label="Destination" value="Available when verified" />
            <PreviewDetailRow label="Transaction hash" value="Available after you submit" />
            <AppText tone="secondary" variant="micro">No email, one-time code, or private payment link is shown here.</AppText>
          </GlassCard>
          <ProofGuard />
          <View style={styles.flexSpacer} />
          <Button disabled label="View on Arcscan" onPress={() => undefined} variant="secondary" />
        </>
      ) : null}
      {!loading && !error && params.id && !item ? (
        <EmptyState icon="info" message="The proof is unavailable for this secure session." title="Technical details not found" />
      ) : null}
      {!loading && !error && !showPreview && !params.id ? (
        <EmptyState icon="info" message="Open technical details from a transaction to see verified proof." title="No transaction selected" />
      ) : null}
      {item ? (
        <>
          <GlassCard>
            <DetailRow label="Network" value="Arc Testnet" />
            <DetailRow label="Record type" value={item.kind.replaceAll('_', ' ')} />
            <DetailRow label="Created" value={new Date(item.createdAt).toLocaleString()} />
            {item.counterpartyAddress ? (
              <DetailRow label="Counterparty" mono value={shortenAddress(item.counterpartyAddress)} />
            ) : null}
            {item.chainClaimId ? <DetailRow label="Chain claim ID" mono value={shortenAddress(item.chainClaimId)} /> : null}
          </GlassCard>
          {item.txs.map((tx) => (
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

function PreviewDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.previewRow}>
      <AppText style={styles.previewLabel} tone="secondary" variant="overline">{label}</AppText>
      <AppText style={styles.previewValue} variant="overline">{value}</AppText>
    </View>
  );
}

function ProofGuard() {
  return (
    <GlassCard style={styles.proofGuard}>
      <View style={styles.proofIcon}>
        <IconGlyph name="shield" size={22} />
      </View>
      <View style={styles.proofCopy}>
        <AppText variant="body">Verified Arcscan link</AppText>
        <AppText numberOfLines={2} style={styles.proofMessage} tone="secondary" variant="caption">Arcscan opens only when a verified transaction hash is available.</AppText>
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  screenContent: { gap: spacing[12] },
  hero: { height: 118, gap: spacing[12], marginTop: 3 },
  technicalCard: { height: 264, padding: spacing[16], gap: spacing[12], ...elevation.card },
  disclosureHeading: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: spacing[8] },
  disclosureTitle: { flex: 1, fontFamily: 'PlusJakartaSans-SemiBold' },
  expandedChevron: { width: 18, height: 18, transform: [{ rotate: '-90deg' }] },
  previewRow: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  previewLabel: { fontFamily: 'PlusJakartaSans-Medium', letterSpacing: 0, textTransform: 'none' },
  previewValue: { flex: 1, textAlign: 'right', fontFamily: 'PlusJakartaSans-SemiBold', letterSpacing: 0, textTransform: 'none' },
  proofGuard: { height: 94, flexDirection: 'row', alignItems: 'center', gap: spacing[12], ...elevation.card },
  proofIcon: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: '#E6ECFA', alignItems: 'center', justifyContent: 'center' },
  proofCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  proofMessage: { width: '100%', flexShrink: 0 },
  flexSpacer: { flex: 1 },
});
