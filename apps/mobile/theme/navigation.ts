import { StyleSheet } from 'react-native';

import { colors, layout, spacing } from './tokens';

export const tabBarStyles = StyleSheet.create({
  visible: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: layout.tabBarBottom,
    height: layout.tabBarHeight,
    paddingHorizontal: 30,
    paddingVertical: spacing[8],
    borderTopWidth: 0,
    backgroundColor: colors.surfaceNavigation,
    shadowOpacity: 0,
    elevation: 0,
  },
  hidden: { display: 'none' },
});
