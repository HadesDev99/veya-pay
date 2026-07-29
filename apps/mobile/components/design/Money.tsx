import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View, type PressableProps } from 'react-native';

import { colors, elevation, layout, motion, radius, spacing, statusColors, type StatusTone } from '../../theme';
import { AppText } from './AppText';
import { IconGlyph, type IconName } from './IconGlyph';
import { ProcessingPulse, useReducedMotion } from './Motion';
import { GlassCard } from './Surfaces';
import { StatusPill } from './Feedback';

export function BalanceCard({
  amount,
  loading = false,
}: {
  amount: string;
  loading?: boolean;
}) {
  return (
    <GlassCard elevated style={styles.balanceCard}>
      {loading ? (
        <View accessibilityLabel="Loading balance" style={styles.balanceSkeleton} />
      ) : (
        <AppText adjustsFontSizeToFit minimumFontScale={0.72} numberOfLines={1} variant="balance">
          {amount}
        </AppText>
      )}
    </GlassCard>
  );
}

export function TransactionRow({
  title,
  subtitle,
  amount,
  status,
  tone = 'neutral',
  direction = 'wallet',
  onPress,
  footer,
}: {
  title: string;
  subtitle?: string;
  amount: string;
  status: string;
  tone?: StatusTone;
  direction?: IconName;
  onPress?: PressableProps['onPress'];
  footer?: ReactNode;
}) {
  const palette = statusColors[tone];
  const content = (
    <GlassCard style={styles.transactionCard}>
      <View style={styles.transactionSummary}>
        <View style={[styles.direction, { backgroundColor: palette.tint }]}>
          <IconGlyph name={direction} color={palette.text} />
        </View>
        <View style={styles.transactionCopy}>
          <AppText style={styles.transactionTitle} variant="caption">{title}</AppText>
          {subtitle ? (
            <AppText numberOfLines={2} tone="secondary" variant="micro">
              {subtitle}
            </AppText>
          ) : null}
        </View>
        <AppText style={styles.transactionAmount} variant="caption">
          {amount}
        </AppText>
      </View>
      <StatusPill label={status} tone={tone} />
      {footer}
    </GlassCard>
  );
  if (!onPress) return content;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${amount}, ${status}`}
      onPress={onPress}
      style={({ pressed }) => pressed && styles.pressed}
    >
      {content}
    </Pressable>
  );
}

function TimelineDot({
  tone,
  active = false,
  iconName,
}: {
  tone: StatusTone;
  active?: boolean;
  iconName?: IconName;
}) {
  const palette = statusColors[tone];
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const previousTone = useRef(tone);
  useEffect(() => {
    if (previousTone.current === tone) return;
    previousTone.current = tone;
    if (reduced) return;
    scale.setValue(0.8);
    Animated.timing(scale, {
      toValue: 1,
      duration: motion.standard,
      easing: Easing.out(Easing.ease),
      useNativeDriver: true,
    }).start();
  }, [tone, reduced, scale]);
  return (
    <ProcessingPulse active={active}>
      <Animated.View
        style={[styles.timelineDot, { backgroundColor: palette.tint, transform: [{ scale }] }]}
      >
        <IconGlyph
          name={iconName ?? (tone === 'success' ? 'check' : 'clock')}
          size={18}
          color={palette.text}
        />
      </Animated.View>
    </ProcessingPulse>
  );
}

export function Timeline({
  items,
}: {
  items: Array<{
    title: string;
    detail?: string;
    tone?: StatusTone;
    trailing?: string;
    active?: boolean;
    iconName?: IconName;
  }>;
}) {
  return (
    <View style={styles.timeline}>
      {items.map((item, index) => {
        const tone = item.tone ?? 'neutral';
        const isLast = index === items.length - 1;
        return (
          <View key={`${item.title}-${index}`} style={styles.timelineItem}>
            <View style={styles.timelineRail}>
              <TimelineDot active={item.active} iconName={item.iconName} tone={tone} />
              {!isLast ? <View style={styles.timelineLine} /> : null}
            </View>
            <View style={styles.timelineCopy}>
              <View style={styles.timelineTitle}>
                <AppText variant="caption">{item.title}</AppText>
                {item.trailing ? (
                  <AppText tone="secondary" variant="supporting">
                    {item.trailing}
                  </AppText>
                ) : null}
              </View>
              {item.detail ? (
                <AppText tone="secondary" variant="supporting">
                  {item.detail}
                </AppText>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  balanceCard: {
    height: 112,
    padding: spacing[24],
    backgroundColor: colors.surfaceCardStrong,
    overflow: 'hidden',
    justifyContent: 'center',
    ...elevation.hero,
  },
  balanceSkeleton: {
    width: '72%',
    height: 44,
    borderRadius: radius.control,
    backgroundColor: colors.neutralTint,
  },
  transactionCard: { height: 134 },
  transactionSummary: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  direction: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transactionCopy: { flex: 1, minWidth: 0, minHeight: 46, gap: 3 },
  transactionTitle: { fontFamily: 'PlusJakartaSans-SemiBold' },
  transactionAmount: {
    width: 88,
    textAlign: 'right',
    fontFamily: 'PlusJakartaSans-Bold',
    fontVariant: ['tabular-nums'],
  },
  pressed: { opacity: 0.76, transform: [{ scale: 0.995 }] },
  timeline: { width: '100%' },
  timelineItem: { minHeight: 60, flexDirection: 'row', gap: spacing[12] },
  timelineRail: { width: 40, alignItems: 'center' },
  timelineDot: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  timelineLine: { position: 'absolute', top: 40, bottom: -20, width: 2, backgroundColor: colors.neutralTint },
  timelineCopy: { flex: 1, minWidth: 0, gap: spacing[4], paddingBottom: spacing[16] },
  timelineTitle: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing[8] },
});
