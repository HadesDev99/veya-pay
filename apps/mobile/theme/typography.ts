import type { TextStyle } from 'react-native';

export type TypographyRole =
  | 'amount'
  | 'balance'
  | 'display'
  | 'section'
  | 'body'
  | 'caption'
  | 'supporting'
  | 'overline'
  | 'micro';

export const typography: Record<TypographyRole, TextStyle> = {
  amount: { fontFamily: 'PlusJakartaSans-ExtraBold', fontSize: 40, lineHeight: 48 },
  balance: { fontFamily: 'PlusJakartaSans-ExtraBold', fontSize: 36, lineHeight: 44, fontVariant: ['tabular-nums'] },
  display: { fontFamily: 'PlusJakartaSans-Bold', fontSize: 26, lineHeight: 34 },
  section: { fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, lineHeight: 24 },
  body: { fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 15, lineHeight: 22 },
  caption: { fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, lineHeight: 18 },
  supporting: { fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, lineHeight: 18 },
  overline: {
    fontFamily: 'PlusJakartaSans-Bold',
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  micro: { fontFamily: 'PlusJakartaSans-Medium', fontSize: 10, lineHeight: 14 },
};
