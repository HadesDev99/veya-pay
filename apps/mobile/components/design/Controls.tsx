import { useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { colors, elevation, layout, motion, radius, spacing, typography } from '../../theme';
import { AppText } from './AppText';
import { IconGlyph, type IconName } from './IconGlyph';
import { useReducedMotion } from './Motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// 120ms press cue per the motion contract; reduced motion skips the scale.
function usePressScale(disabled: boolean) {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;
  const animateTo = (toValue: number) =>
    Animated.timing(scale, {
      toValue,
      duration: motion.fast,
      easing: Easing.out(Easing.ease),
      useNativeDriver: true,
    }).start();
  return {
    pressed,
    pressStyle: { transform: [{ scale }] },
    onPressIn: () => {
      setPressed(true);
      if (!reduced && !disabled) animateTo(0.97);
    },
    onPressOut: () => {
      setPressed(false);
      animateTo(1);
    },
  };
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: NonNullable<PressableProps['onPress']>;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  testID?: string;
}) {
  const unavailable = loading || disabled;
  const { pressed, pressStyle, onPressIn, onPressOut } = usePressScale(unavailable);
  const foreground =
    variant === 'primary' || variant === 'destructive'
      ? colors.actionOnPrimary
      : variant === 'secondary'
        ? colors.textPrimary
        : colors.actionPrimary;
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy: loading, disabled: unavailable }}
      disabled={unavailable}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      testID={testID}
      style={[
        styles.button,
        buttonStyles[variant],
        pressed && !unavailable && styles.pressed,
        unavailable && styles.disabled,
        style,
        pressStyle,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <>
          {icon ? <IconGlyph name={icon} size={20} color={foreground} /> : null}
          <AppText
            numberOfLines={2}
            style={[styles.buttonLabel, { color: foreground }]}
            variant="body"
          >
            {label}
          </AppText>
        </>
      )}
    </AnimatedPressable>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
  tone = 'glass',
  size = layout.minTouchTarget,
}: {
  icon: IconName;
  label: string;
  onPress: NonNullable<PressableProps['onPress']>;
  disabled?: boolean;
  tone?: 'glass' | 'solid' | 'ghost';
  size?: number;
}) {
  const foreground = tone === 'solid' ? colors.actionOnPrimary : colors.actionPrimary;
  const { pressed, pressStyle, onPressIn, onPressOut } = usePressScale(disabled);
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      style={[
        styles.iconButton,
        tone === 'solid' && styles.iconButtonSolid,
        tone === 'ghost' && styles.iconButtonGhost,
        { width: Math.max(layout.minTouchTarget, size), height: Math.max(layout.minTouchTarget, size) },
        pressed && styles.pressed,
        disabled && styles.disabled,
        pressStyle,
      ]}
    >
      <IconGlyph name={icon} size={22} color={foreground} />
    </AnimatedPressable>
  );
}

export function SwitchControl({
  label,
  value,
  onValueChange,
}: {
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      hitSlop={8}
      onPress={() => onValueChange(!value)}
      style={[styles.switchTrack, value ? styles.switchTrackOn : styles.switchTrackOff]}
    >
      <View style={[styles.switchKnob, value && styles.switchKnobOn]} />
    </Pressable>
  );
}

export function TextField({
  label,
  helper,
  error,
  leading,
  trailing,
  containerStyle,
  visualFocused = false,
  editable = true,
  ...inputProps
}: Omit<TextInputProps, 'style'> & {
  label: string;
  helper?: string;
  error?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  visualFocused?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.fieldGroup, containerStyle]}>
      <AppText variant="caption">{label}</AppText>
      <View
        style={[
          styles.field,
          (focused || visualFocused) && styles.fieldFocused,
          Boolean(error) && styles.fieldError,
          !editable && styles.disabled,
        ]}
      >
        {leading}
        <TextInput
          {...inputProps}
          accessibilityLabel={inputProps.accessibilityLabel ?? label}
          editable={editable}
          onBlur={(event) => {
            setFocused(false);
            inputProps.onBlur?.(event);
          }}
          onFocus={(event) => {
            setFocused(true);
            inputProps.onFocus?.(event);
          }}
          placeholderTextColor={colors.textTertiary}
          style={styles.input}
        />
        {trailing}
      </View>
      {error ? (
        <AppText accessibilityLiveRegion="polite" tone="danger" variant="supporting">
          {error}
        </AppText>
      ) : helper ? (
        <AppText tone="secondary" variant="supporting">
          {helper}
        </AppText>
      ) : null}
    </View>
  );
}

export function AppHeader({
  title,
  subtitle,
  leading,
  trailing,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <View style={styles.header}>
      {leading ? <View style={styles.headerAction}>{leading}</View> : null}
      <View style={styles.headerCopy}>
        <AppText variant="section">{title}</AppText>
        {subtitle ? (
          <AppText tone="secondary" variant="caption">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {trailing ? <View style={styles.headerAction}>{trailing}</View> : null}
    </View>
  );
}

const buttonStyles = StyleSheet.create({
  primary: { backgroundColor: colors.actionPrimary, borderColor: 'transparent' },
  secondary: { backgroundColor: colors.surfaceCardStrong, borderColor: colors.borderStrong, borderWidth: 1 },
  ghost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  destructive: { backgroundColor: colors.dangerSolid, borderColor: 'transparent' },
});

const styles = StyleSheet.create({
  button: {
    minHeight: 52,
    minWidth: layout.minTouchTarget,
    paddingHorizontal: spacing[20],
    paddingVertical: spacing[12],
    borderRadius: radius.control,
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[8],
    ...elevation.control,
  },
  buttonLabel: { textAlign: 'center' },
  // Scale is animated via usePressScale (120ms); style only dims.
  pressed: { opacity: 0.76 },
  disabled: { opacity: 0.48 },
  iconButton: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceCard,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.control,
  },
  iconButtonSolid: { backgroundColor: colors.actionPrimary, ...elevation.floating },
  iconButtonGhost: { backgroundColor: 'transparent', shadowOpacity: 0, elevation: 0 },
  switchTrack: {
    width: 48,
    height: 28,
    flexShrink: 0,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  switchTrackOn: { backgroundColor: colors.actionPrimary },
  switchTrackOff: { backgroundColor: '#EFEFF5', borderWidth: 1, borderColor: '#7C7A88' },
  switchKnob: {
    width: 22,
    height: 22,
    marginLeft: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceCard,
    borderWidth: 1,
    borderColor: colors.border,
    ...elevation.control,
  },
  switchKnobOn: { transform: [{ translateX: 20 }] },
  fieldGroup: { width: '100%', gap: spacing[8] },
  field: {
    minHeight: 56,
    width: '100%',
    paddingHorizontal: spacing[16],
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.control,
    backgroundColor: colors.surfaceControl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[12],
  },
  fieldError: { borderColor: colors.dangerSolid },
  fieldFocused: { borderColor: colors.actionPrimary, borderWidth: 2 },
  input: {
    ...typography.body,
    minHeight: layout.minTouchTarget,
    flex: 1,
    color: colors.textPrimary,
    paddingVertical: spacing[8],
  },
  header: {
    minHeight: 64,
    alignSelf: 'stretch',
    marginTop: -20,
    marginHorizontal: -layout.screenGutter,
    marginBottom: spacing[4],
    paddingHorizontal: layout.screenGutter,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[12],
  },
  headerAction: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
});
