import type { ComponentProps } from 'react';
import { Text } from 'react-native';

import { colors, typography, type TypographyRole } from '../../theme';

type Props = ComponentProps<typeof Text> & {
  variant?: TypographyRole;
  tone?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning' | 'info';
};

const toneColors = {
  primary: colors.textPrimary,
  secondary: colors.textSecondary,
  danger: colors.dangerText,
  success: colors.successText,
  warning: colors.warningText,
  info: colors.infoText,
} as const;

export function AppText({
  variant = 'body',
  tone = 'primary',
  style,
  maxFontSizeMultiplier = 2,
  ...props
}: Props) {
  return (
    <Text
      {...props}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[typography[variant], { color: toneColors[tone], flexShrink: 1 }, style]}
    />
  );
}
