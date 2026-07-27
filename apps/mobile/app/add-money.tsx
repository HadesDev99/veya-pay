import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  AppHeader,
  AppScreen,
  AppText,
  GlassCard,
  IconButton,
  IconGlyph,
} from '../components/design';
import { colors, elevation, radius, spacing } from '../theme';

function FundingMethod({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: 'wallet' | 'qr';
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityHint={detail}
      accessibilityLabel={title}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.method, pressed && styles.pressed]}
    >
      <View style={styles.methodIcon}>
        <IconGlyph name={icon} size={20} />
      </View>
      <View style={styles.flexCopy}>
        <AppText>{title}</AppText>
        <AppText tone="secondary" variant="caption">{detail}</AppText>
      </View>
      <IconGlyph name="chevron" size={20} />
    </Pressable>
  );
}

export default function AddMoneyScreen() {
  const router = useRouter();

  return (
    <AppScreen testID="add-money-methods">
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title="Add money"
      />

      <View style={styles.hero}>
        <AppText variant="overline">Add money</AppText>
        <AppText variant="display">Choose how to add USDC</AppText>
        <AppText tone="secondary">
          Deposit from another wallet or receive from a VeyaPay user.
        </AppText>
      </View>

      <FundingMethod
        detail="Send USDC to your Arc address"
        icon="wallet"
        onPress={() => router.push('/deposit-usdc')}
        title="Wallet or exchange"
      />
      <FundingMethod
        detail="Share profile or request payment"
        icon="qr"
        onPress={() => router.push('/receive')}
        title="Another VeyaPay user"
      />

      <GlassCard style={styles.infoCard}>
        <View style={styles.infoIcon}>
          <IconGlyph name="info" size={22} />
        </View>
        <View style={styles.flexCopy}>
          <AppText>Bank or card unavailable</AppText>
          <AppText tone="secondary" variant="caption">
            VeyaPay does not support fiat purchases in this version.
          </AppText>
        </View>
      </GlassCard>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  flexCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  hero: { gap: spacing[12] },
  method: {
    minHeight: 68,
    padding: spacing[12],
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[12],
    ...elevation.card,
  },
  methodIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.control,
    backgroundColor: colors.actionSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.72 },
  infoCard: { flexDirection: 'row', alignItems: 'center' },
  infoIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.control,
    backgroundColor: colors.actionSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
