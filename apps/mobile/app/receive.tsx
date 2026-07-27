import { Share, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';

import { useWallet } from '../context/WalletProvider';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
} from '../components/design';
import { colors, radius, spacing } from '../theme';

/** Deep link mở thẳng Send / Recipient với @username đã điền sẵn — khớp
 * `scheme` khai trong app.json, đọc ở app/(tabs)/send.tsx qua param `to`. */
function profileLink(username: string): string {
  return `veyapay://send?to=${encodeURIComponent(`@${username}`)}`;
}

export default function ReceiveScreen() {
  const router = useRouter();
  const wallet = useWallet();
  const { qaState } = useLocalSearchParams<{ qaState?: string }>();
  const username = __DEV__ && qaState === 'ready' ? 'tuan' : wallet.sessionUser?.username;

  async function shareProfile() {
    if (!username) return;
    await Share.share({ message: `Send me USDC on VeyaPay: @${username} — ${profileLink(username)}` });
  }

  return (
    <AppScreen testID="receive-profile">
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Receive USDC" />
      <GlassCard style={styles.identityCard}>
        {username ? (
          <View accessibilityLabel={`QR code for @${username}`} style={styles.qrFrame}>
            <QRCode backgroundColor={colors.surfaceCardStrong} size={220} value={profileLink(username)} />
          </View>
        ) : (
          <View style={styles.receiveIcon}><IconGlyph name="receive" size={34} /></View>
        )}
        <AppText variant="section">{username ? `@${username}` : 'Username not set'}</AppText>
        {!username ? <AppText style={styles.centerText} tone="secondary" variant="caption">Finish onboarding before sharing your receive profile.</AppText> : null}
      </GlassCard>
      <View style={styles.flexSpacer} />
      {username ? <Button label="Share profile" onPress={shareProfile} /> : <Button label="Choose username" onPress={() => router.push('/onboarding')} />}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  centerText: { textAlign: 'center' },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  identityCard: { minHeight: 332, padding: spacing[20], alignItems: 'center', justifyContent: 'center', gap: spacing[20] },
  qrFrame: { width: 252, height: 252, alignItems: 'center', justifyContent: 'center', borderRadius: radius.card, backgroundColor: colors.surfaceCardStrong },
  receiveIcon: { width: 84, height: 84, borderRadius: radius.card, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
});
