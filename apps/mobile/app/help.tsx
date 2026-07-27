import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';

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

const DIAGNOSTIC_ID = 'VP-MOBILE-SUPPORT';

export default function HelpScreen() {
  return (
    <AppScreen contentStyle={styles.screenContent} scroll={false}>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title="Help & support"
      />
      <View style={styles.hero}>
        <AppText variant="overline">Support</AppText>
        <AppText variant="display">How can we help?</AppText>
        <AppText tone="secondary">Choose a topic, or contact us for help.</AppText>
      </View>
      <HelpTopic icon="send" title="Payment status" message="Track a payment or view it on Arcscan" onPress={() => router.push('/(tabs)/activity')} />
      <HelpTopic icon="mail" title="Sign in" message="Help with email codes or access" onPress={() => router.replace('/')} />
      <HelpTopic icon="wallet" title="Refunds" message="Get back an expired payment" onPress={() => router.push('/(tabs)/activity')} />
      <SupportGuard />
      <View style={styles.flexSpacer} />
      <Button
        label="Contact support"
        onPress={() => void Linking.openURL(`mailto:support@veyapay.xyz?subject=${DIAGNOSTIC_ID}`)}
      />
      <AppText style={styles.footer} tone="secondary" variant="caption">We’ll include a diagnostic ID, not your code or full payment link.</AppText>
    </AppScreen>
  );
}

function SupportGuard() {
  return (
    <GlassCard style={styles.supportGuard}>
      <View style={styles.guardIcon}><IconGlyph name="shield" size={22} /></View>
      <View style={styles.guardCopy}>
        <AppText variant="body">Protect your account</AppText>
        <AppText numberOfLines={2} style={styles.guardMessage} tone="secondary" variant="caption">Never share a one-time code, private key, or full payment link.</AppText>
      </View>
    </GlassCard>
  );
}

function HelpTopic({
  icon,
  title,
  message,
  onPress,
}: {
  icon: 'send' | 'mail' | 'wallet';
  title: string;
  message: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      <GlassCard style={styles.topic}>
        <View style={styles.topicIcon}><IconGlyph name={icon} size={20} /></View>
        <View style={styles.topicCopy}>
          <AppText variant="body">{title}</AppText>
          <AppText tone="secondary" variant="caption">{message}</AppText>
        </View>
        <IconGlyph color={colors.textSecondary} name="chevron" size={18} />
      </GlassCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenContent: { gap: spacing[16] },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  footer: { textAlign: 'center' },
  hero: { gap: spacing[12] },
  topic: { height: 72, flexDirection: 'row', alignItems: 'center', padding: spacing[12], ...elevation.card },
  topicIcon: { width: 40, height: 40, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  topicCopy: { flex: 1, gap: spacing[4] },
  supportGuard: { height: 94, flexDirection: 'row', alignItems: 'center', gap: spacing[12], ...elevation.card },
  guardIcon: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: '#FBEFD8', alignItems: 'center', justifyContent: 'center' },
  guardCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  guardMessage: { width: '100%', flexShrink: 0 },
  pressed: { opacity: 0.76 },
});
