// MB1: tab layout Home / Send / Activity. Send + Activity là placeholder
// (làm thật ở MB3/MB5), Home dùng WalletProvider context để hiện trạng thái
// login + EOA + MSCA.
import { Tabs, useGlobalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { IconGlyph, type IconName } from '../../components/design';
import { useWallet } from '../../context/WalletProvider';
import { colors, elevation, tabBarStyles } from '../../theme';

function TabIcon({ name, focused }: { name: IconName; focused: boolean }) {
  return (
    <View style={[styles.iconBox, focused && styles.iconBoxActive]}>
      <IconGlyph
        name={name}
        size={20}
        color={focused ? colors.actionOnPrimary : colors.textSecondary}
      />
    </View>
  );
}

export default function TabsLayout() {
  const wallet = useWallet();
  const { qaState, view } = useGlobalSearchParams<{ qaState?: string; view?: string }>();
  const qaTabState = __DEV__ && (qaState?.startsWith('home-') || qaState?.startsWith('send-') || view === 'preview' || view === 'offline');
  // Trước khi đăng nhập/wallet sẵn sàng, Home tự vẽ luồng auth toàn màn
  // (Figma không có tab chrome ở các màn này) — ẩn tab bar để khỏi đè lên
  // CTA chính (đã từng khiến tap trúng tab bar thay vì nút).
  const showTabBar = Boolean(qaTabState) || wallet.isAuthenticated
    && wallet.status === 'ready'
    && wallet.sessionStatus === 'ready'
    && Boolean(wallet.sessionUser);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarHideOnKeyboard: true,
        sceneStyle: styles.scene,
        tabBarStyle: showTabBar ? tabBarStyles.visible : tabBarStyles.hidden,
        tabBarItemStyle: styles.tabItem,
        tabBarActiveTintColor: colors.textPrimary,
        tabBarInactiveTintColor: colors.textSecondary,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarIcon: ({ focused }) => <TabIcon focused={focused} name="home" /> }}
      />
      <Tabs.Screen
        name="send"
        options={{ title: 'Send', tabBarIcon: ({ focused }) => <TabIcon focused={focused} name="send" /> }}
      />
      <Tabs.Screen
        name="activity"
        options={{ title: 'Activity', tabBarIcon: ({ focused }) => <TabIcon focused={focused} name="activity" /> }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  scene: { backgroundColor: 'transparent' },
  tabItem: { height: 52 },
  iconBox: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxActive: {
    backgroundColor: colors.actionPrimary,
    ...elevation.floating,
  },
});
