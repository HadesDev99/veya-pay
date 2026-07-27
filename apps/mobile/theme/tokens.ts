import type { TextStyle, ViewStyle } from 'react-native';

export const colors = {
  canvas: '#E9E8E6',
  canvasWarm: '#ECE9DF',
  canvasLilac: '#DDD9EB',
  canvasBlue: '#DDEBF1',
  surfaceCard: 'rgba(255,255,255,0.34)',
  surfaceCardStrong: 'rgba(255,255,255,0.44)',
  surfaceControl: 'rgba(255,255,255,0.32)',
  surfaceSunken: 'rgba(255,255,255,0.22)',
  surfaceNavigation: 'transparent',
  border: 'rgba(255,255,255,0.28)',
  borderStrong: 'rgba(255,255,255,0.42)',
  textPrimary: '#17161D',
  textSecondary: '#5E5D6B',
  textTertiary: '#737280',
  actionPrimary: 'rgba(44,44,46,0.98)',
  actionOnPrimary: '#FFFFFF',
  actionSoft: 'rgba(255,255,255,0.32)',
  actionDisabled: '#A8A7AE',
  successSolid: '#15703F',
  successTint: '#E4F4EC',
  successText: '#15703F',
  warningSolid: '#9A6500',
  warningTint: '#FFF2D6',
  warningText: '#744C00',
  infoSolid: '#245F9E',
  infoTint: '#E5F1FC',
  infoText: '#245F9E',
  dangerSolid: '#B33A2B',
  dangerTint: '#FBE9E6',
  dangerText: '#9E2F23',
  neutralSolid: '#605F6E',
  neutralTint: '#ECEBF0',
  neutralText: '#53525F',
  focus: '#245F9E',
  scrim: 'rgba(23,22,29,0.42)',
} as const;

export const spacing = {
  4: 4,
  8: 8,
  12: 12,
  16: 16,
  20: 20,
  24: 24,
  32: 32,
} as const;

export const radius = {
  control: 12,
  card: 16,
  sheet: 26,
  pill: 999,
} as const;

export const layout = {
  screenGutter: spacing[20],
  minTouchTarget: 44,
  iosReviewWidth: 390,
  androidReviewWidth: 360,
  tabBarHeight: 72,
  tabBarBottom: 10,
  // Absolute tab bar includes the platform bottom safe area; its 52px active
  // control rises above the nominal 72px bar. Reserve the full visual/hit area
  // for every tab screen CTA.
  tabBarContentInset: 136,
} as const;

// Figma "03 — Motion" (node 359:2). Motion contract: 120ms press,
// 200ms local state, 320ms terminal emphasis. Success never advances on a
// timer; reduced motion removes translate/scale but keeps copy and state.
export const motion = {
  instant: 0,
  fast: 120,
  standard: 200,
  emphasis: 320,
  reduced: 0,
  // distance/default 8–16px: short spatial cue for enter transitions
  distance: 12,
  // loop/processing 1.2s: only while an authoritative state is in flight
  loopProcessing: 1200,
} as const;

export const elevation = {
  control: {
    shadowColor: '#404047',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.02,
    shadowRadius: 8,
    elevation: 2,
  } satisfies ViewStyle,
  card: {
    shadowColor: '#404047',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.02,
    shadowRadius: 14,
    elevation: 4,
  } satisfies ViewStyle,
  hero: {
    shadowColor: '#404047',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.035,
    shadowRadius: 20,
    elevation: 6,
  } satisfies ViewStyle,
  floating: {
    shadowColor: '#2C2C2E',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 9,
    elevation: 7,
  } satisfies ViewStyle,
} as const;

export type StatusTone = 'success' | 'warning' | 'info' | 'danger' | 'neutral';

export const statusColors: Record<
  StatusTone,
  { solid: string; tint: string; text: string }
> = {
  success: { solid: colors.successSolid, tint: colors.successTint, text: colors.successText },
  warning: { solid: colors.warningSolid, tint: colors.warningTint, text: colors.warningText },
  info: { solid: colors.infoSolid, tint: colors.infoTint, text: colors.infoText },
  danger: { solid: colors.dangerSolid, tint: colors.dangerTint, text: colors.dangerText },
  neutral: { solid: colors.neutralSolid, tint: colors.neutralTint, text: colors.neutralText },
};

export const monoText: TextStyle = {
  fontFamily: 'Courier',
  fontVariant: ['tabular-nums'],
};
