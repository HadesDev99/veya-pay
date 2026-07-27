import { Pressable, Share, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { useWallet } from '../context/WalletProvider';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
} from '../components/design';
import { colors, elevation, radius, spacing } from '../theme';

function redactEmail(email: string | null) {
  if (!email) return 'Verified sign-in';
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 1)}•••@${domain}` : 'Verified sign-in';
}

function ProfileLink({ icon, title, detail, onPress }: { icon: 'qr' | 'bell' | 'shield'; title: string; detail: string; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={`${title}. ${detail}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.linkCard, pressed && styles.pressed]}>
      <View style={styles.linkIcon}><IconGlyph name={icon} /></View>
      <View style={styles.flexCopy}>
        <AppText>{title}</AppText>
        <AppText tone="secondary" variant="caption">{detail}</AppText>
      </View>
      <IconGlyph name="chevron" size={18} />
    </Pressable>
  );
}

export default function ProfileScreen() {
  const router = useRouter();
  const wallet = useWallet();
  const { qaState } = useLocalSearchParams<{ qaState?: string }>();
  const qaReady = __DEV__ && qaState === 'ready';
  const username = qaReady ? 'tuan' : wallet.sessionUser?.username;

  async function shareProfile() {
    if (!username) return;
    await Share.share({ message: `Send me USDC on VeyaPay: @${username}` });
  }

  return (
    <AppScreen testID="profile-overview">
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Profile" />
      <GlassCard style={styles.identityCard}>
        <View style={styles.avatar}><IconGlyph name="user" size={32} /></View>
        <AppText variant="display">{username ? `@${username}` : 'VeyaPay profile'}</AppText>
        <AppText tone="secondary" variant="caption">{redactEmail(qaReady ? 'alice@example.com' : wallet.email)} · Verified</AppText>
      </GlassCard>
      <ProfileLink detail={username ? `Share @${username} or your public QR` : 'Choose a public username'} icon="qr" onPress={() => router.push('/receive')} title="Receive USDC" />
      <ProfileLink detail="Choose payment alerts" icon="bell" onPress={() => router.push('/settings/notifications')} title="Notifications" />
      <ProfileLink detail="Protect sensitive details" icon="shield" onPress={() => router.push('/settings/privacy')} title="Privacy & security" />
      <View style={styles.flexSpacer} />
      {!username ? <Button label="Finish profile setup" onPress={() => router.push('/onboarding')} variant="secondary" /> : null}
      <Button disabled={!username} label="Share profile" onPress={() => void shareProfile()} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 72, height: 72, borderRadius: radius.card, backgroundColor: colors.surfaceCardStrong, alignItems: 'center', justifyContent: 'center', ...elevation.control },
  flexCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  identityCard: { alignItems: 'center', padding: spacing[20], backgroundColor: colors.actionSoft },
  linkCard: { minHeight: 68, width: '100%', flexDirection: 'row', alignItems: 'center', gap: spacing[12], padding: spacing[12], borderRadius: radius.card, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceCard, ...elevation.card },
  linkIcon: { width: 40, height: 40, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.76 },
});
