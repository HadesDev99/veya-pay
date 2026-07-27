import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { colors, elevation, layout, radius, spacing } from '../../theme';
import { AppText } from './AppText';

type ScreenProps = {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

function AuroraBackdrop() {
  return (
    <Svg
      height="100%"
      pointerEvents="none"
      preserveAspectRatio="none"
      style={StyleSheet.absoluteFill}
      width="100%"
    >
      <Defs>
        <LinearGradient id="auroraBase" x1="-32.405%" x2="132.405%" y1="32.405%" y2="67.595%">
          <Stop offset="0.14644" stopColor={colors.canvasLilac} />
          <Stop offset="0.31615" stopColor="#E5E8E2" />
          <Stop offset="0.5" stopColor={colors.canvasWarm} />
          <Stop offset="0.66971" stopColor="#E9E0E7" />
          <Stop offset="0.85356" stopColor={colors.canvasBlue} />
        </LinearGradient>
        <LinearGradient id="auroraLight" x1="-32.405%" x2="132.405%" y1="67.595%" y2="32.405%">
          <Stop offset="0.14644" stopColor="#CDDDF2" stopOpacity={0.2} />
          <Stop offset="0.48586" stopColor="#FFFFFF" stopOpacity={0} />
          <Stop offset="0.85356" stopColor="#E1D3E8" stopOpacity={0.18} />
        </LinearGradient>
      </Defs>
      <Rect fill="url(#auroraBase)" height="100%" width="100%" />
      <Rect fill="url(#auroraLight)" height="100%" width="100%" />
    </Svg>
  );
}

export function AppScreen({
  children,
  scroll = true,
  edges = ['top'],
  contentStyle,
  testID,
}: ScreenProps) {
  const content = <View style={[styles.screenContent, contentStyle]}>{children}</View>;
  return (
    <View style={styles.screen} testID={testID}>
      <AuroraBackdrop />
      <SafeAreaView edges={edges} style={styles.flex}>
        {scroll ? (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {content}
          </ScrollView>
        ) : (
          content
        )}
      </SafeAreaView>
    </View>
  );
}

export function KeyboardScreen({
  children,
  edges = ['top'],
  contentStyle,
  testID,
  ...scrollProps
}: Omit<ScreenProps, 'scroll'> & Omit<ScrollViewProps, 'contentContainerStyle'>) {
  return (
    <View style={styles.screen} testID={testID}>
      <AuroraBackdrop />
      <SafeAreaView edges={edges} style={styles.flex}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.flex}
        >
          <ScrollView
            {...scrollProps}
            contentContainerStyle={[styles.scrollContent, styles.keyboardContent, contentStyle]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

export function GlassCard({
  children,
  style,
  elevated = false,
  accessibilityLabel,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  elevated?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      style={[styles.card, elevated && elevation.card, style]}
    >
      {children}
    </View>
  );
}

export function InfoCard({
  title,
  children,
  footer,
}: {
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <GlassCard style={styles.infoCard}>
      {title ? <AppText variant="section">{title}</AppText> : null}
      {children}
      {footer}
    </GlassCard>
  );
}

export function BottomSheetSurface({
  title,
  children,
  footer,
  style,
}: {
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.sheet, elevation.hero, style]}>
      <View style={styles.sheetHandle} />
      {title ? <AppText variant="section">{title}</AppText> : null}
      <View style={styles.sheetBody}>{children}</View>
      {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.canvas, overflow: 'hidden' },
  scrollContent: { flexGrow: 1 },
  screenContent: {
    flex: 1,
    paddingHorizontal: layout.screenGutter,
    paddingVertical: spacing[20],
    paddingTop: 27,
    gap: spacing[16],
  },
  keyboardContent: {
    paddingHorizontal: layout.screenGutter,
    paddingVertical: spacing[20],
    paddingTop: 27,
    gap: spacing[16],
  },
  card: {
    width: '100%',
    padding: spacing[16],
    gap: spacing[12],
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
  },
  infoCard: { minHeight: 96 },
  sheet: {
    width: '100%',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing[20],
    paddingBottom: spacing[24],
    backgroundColor: colors.surfaceCardStrong,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    gap: spacing[16],
  },
  sheetHandle: {
    width: 44,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.neutralSolid,
    opacity: 0.25,
    alignSelf: 'center',
    marginTop: spacing[12],
  },
  sheetBody: { gap: spacing[12] },
  sheetFooter: { gap: spacing[12], paddingTop: spacing[4] },
});
