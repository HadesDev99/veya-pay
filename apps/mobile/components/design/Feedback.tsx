import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, elevation, radius, spacing, statusColors, type StatusTone } from '../../theme';
import { AppText } from './AppText';
import { IconGlyph, type IconName } from './IconGlyph';

const toneIcon: Record<StatusTone, IconName> = {
  success: 'check',
  warning: 'alert',
  info: 'info',
  danger: 'alert',
  neutral: 'info',
};

const layoutTarget = 44;

export function InlineAlert({
  title,
  message,
  tone = 'info',
  action,
  iconName,
}: {
  title?: string;
  message: string;
  tone?: StatusTone;
  action?: ReactNode;
  iconName?: IconName;
}) {
  const palette = statusColors[tone];
  return (
    <View accessibilityRole="alert" style={[styles.alert, !title && !action && styles.alertCompact, { backgroundColor: palette.tint }]}>
      <IconGlyph name={iconName ?? toneIcon[tone]} color={palette.text} />
      <View style={styles.alertCopy}>
        {title ? (
          <AppText style={{ color: palette.text }} variant="caption">
            {title}
          </AppText>
        ) : null}
        <AppText style={{ color: palette.text }} variant="supporting">
          {message}
        </AppText>
        {action}
      </View>
    </View>
  );
}

export function StatusPill({
  label,
  tone = 'neutral',
  icon = true,
  iconName,
}: {
  label: string;
  tone?: StatusTone;
  icon?: boolean;
  iconName?: IconName;
}) {
  const palette = statusColors[tone];
  return (
    <View
      accessibilityLabel={`${label}, status`}
      style={[styles.pill, { backgroundColor: palette.tint }]}
    >
      {icon ? <IconGlyph name={iconName ?? toneIcon[tone]} size={16} color={palette.text} /> : null}
      <AppText numberOfLines={2} style={[styles.pillText, { color: palette.text }]} variant="supporting">
        {label}
      </AppText>
    </View>
  );
}

export function RecipientChip({
  label,
  detail,
  icon = 'user',
}: {
  label: string;
  detail?: string;
  icon?: IconName;
}) {
  const identity = label.split('·')[0]?.trim().replace(/^@/, '') ?? label;
  const initials = identity.slice(0, 2).toUpperCase();
  const verified = icon !== 'mail' || detail === 'Verification link sent' || detail === 'Recipient';
  return (
    <View style={styles.recipient}>
      <View style={styles.avatar}>
        {icon === 'mail' ? <IconGlyph name="mail" size={20} /> : <AppText style={styles.avatarText} variant="caption">{initials}</AppText>}
      </View>
      <View style={styles.recipientCopy}>
        <AppText style={styles.recipientLabel} variant="caption">{label}</AppText>
        {detail ? (
          <AppText style={styles.recipientDetail} tone="secondary" variant="supporting">
            {detail}
          </AppText>
        ) : null}
      </View>
      {verified ? <IconGlyph name="check" size={20} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  alert: {
    width: '100%',
    minHeight: 56,
    borderRadius: radius.control,
    padding: spacing[12],
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[12],
  },
  alertCompact: { alignItems: 'center' },
  alertCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  pill: {
    minHeight: 36,
    minWidth: 190,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing[12],
    paddingVertical: spacing[8],
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[8],
  },
  pillText: { flex: 1, textAlign: 'center', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, lineHeight: 16 },
  recipient: {
    width: '100%',
    minHeight: 76,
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
  avatar: {
    width: layoutTarget,
    height: layoutTarget,
    borderRadius: radius.pill,
    backgroundColor: colors.actionSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: 'PlusJakartaSans-Bold' },
  recipientCopy: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', gap: 3 },
  recipientLabel: { fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 14 },
  recipientDetail: { fontSize: 11, lineHeight: 14 },
});
