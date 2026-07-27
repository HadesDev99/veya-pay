import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppText,
  GlassCard,
  IconGlyph,
  type IconName,
} from '../../design';
import { colors, layout, radius, spacing, statusColors, type StatusTone } from '../../../theme';

export function FilterBar({
  options,
  value,
  onChange,
}: {
  options: Array<{ label: string; value: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.filters}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.filter,
              active && styles.filterActive,
              pressed && styles.pressed,
            ]}
          >
            <AppText
              numberOfLines={1}
              style={active ? styles.filterTextActive : undefined}
              tone={active ? 'primary' : 'secondary'}
              variant="caption"
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon: IconName;
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <GlassCard style={styles.emptyCard}>
      <View style={styles.emptyIcon}>
        <IconGlyph color={colors.textSecondary} name={icon} size={24} />
      </View>
      <AppText style={styles.centerText} variant="section">
        {title}
      </AppText>
      <AppText style={styles.centerText} tone="secondary" variant="caption">
        {message}
      </AppText>
      {action}
    </GlassCard>
  );
}

export function DetailRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <View style={styles.detailRow}>
      <AppText tone="secondary" variant="supporting">
        {label}
      </AppText>
      <AppText selectable style={[styles.detailValue, mono && styles.mono]} variant="supporting">
        {value}
      </AppText>
    </View>
  );
}

export function AmountSummary({
  eyebrow,
  amount,
  supporting,
  tone = 'neutral',
}: {
  eyebrow: string;
  amount: string;
  supporting: string;
  tone?: StatusTone;
}) {
  const palette = statusColors[tone];
  return (
    <View style={[styles.amountSummary, { backgroundColor: palette.tint }]}>
      <AppText style={{ color: palette.text }} variant="overline">
        {eyebrow}
      </AppText>
      <AppText adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} variant="amount">
        {amount}
      </AppText>
      <AppText tone="secondary" variant="caption">
        {supporting}
      </AppText>
    </View>
  );
}

export function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <View accessibilityLabel="Loading" style={styles.skeletonList}>
      {Array.from({ length: count }).map((_, index) => (
        <GlassCard key={index} style={styles.skeletonCard}>
          <View style={styles.skeletonAvatar} />
          <View style={styles.skeletonCopy}>
            <View style={styles.skeletonLineLong} />
            <View style={styles.skeletonLineShort} />
          </View>
        </GlassCard>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', gap: spacing[8], width: '100%' },
  filter: {
    minHeight: layout.minTouchTarget,
    flex: 1,
    paddingHorizontal: spacing[8],
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceCard,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterActive: { backgroundColor: colors.actionPrimary, borderColor: colors.actionPrimary },
  filterTextActive: { color: colors.actionOnPrimary },
  pressed: { opacity: 0.76 },
  emptyCard: {
    minHeight: 236,
    padding: spacing[24],
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[12],
  },
  emptyIcon: {
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: colors.neutralTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: { textAlign: 'center' },
  detailRow: {
    minHeight: layout.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[16],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderStrong,
  },
  detailValue: { flex: 1, textAlign: 'right' },
  mono: { fontFamily: 'Courier', fontVariant: ['tabular-nums'] },
  amountSummary: {
    width: '100%',
    padding: spacing[20],
    borderRadius: radius.card,
    gap: spacing[8],
  },
  skeletonList: { gap: spacing[12] },
  skeletonCard: { minHeight: 112, flexDirection: 'row', alignItems: 'center' },
  skeletonAvatar: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.neutralTint },
  skeletonCopy: { flex: 1, gap: spacing[8] },
  skeletonLineLong: { width: '78%', height: 14, borderRadius: radius.control, backgroundColor: colors.neutralTint },
  skeletonLineShort: { width: '48%', height: 10, borderRadius: radius.control, backgroundColor: colors.neutralTint },
});
