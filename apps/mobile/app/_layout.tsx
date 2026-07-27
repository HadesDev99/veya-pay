// MB1: root layout, bọc toàn app trong WalletProvider (context Dynamic
// auth + EOA + MSCA dùng chung mọi màn, xem apps/mobile/context/WalletProvider.tsx)
// và khai báo Stack cho nhóm tabs (Home/Send/Activity), màn Claim placeholder
// (nhận param id, làm thật ở MB4), và màn spike cũ /dev-spike (giữ nguyên,
// xem README).
import { LogBox } from 'react-native';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { WalletProvider } from '../context/WalletProvider';
// Dev-only: banner LogBox "Open debugger to view warnings" đè lên CTA cuối
// màn hình (không debugger attached), gây khó bấm khi test tay/QA. Không ảnh
// hưởng production (__DEV__ only).
if (__DEV__) {
  LogBox.ignoreAllLogs(true);
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    'PlusJakartaSans-Regular': require('../assets/fonts/PlusJakartaSans-Regular.ttf'),
    'PlusJakartaSans-Medium': require('../assets/fonts/PlusJakartaSans-Medium.ttf'),
    'PlusJakartaSans-SemiBold': require('../assets/fonts/PlusJakartaSans-SemiBold.ttf'),
    'PlusJakartaSans-Bold': require('../assets/fonts/PlusJakartaSans-Bold.ttf'),
    'PlusJakartaSans-ExtraBold': require('../assets/fonts/PlusJakartaSans-ExtraBold.ttf'),
  });

  if (!fontsLoaded) return null;

  return (
    <SafeAreaProvider>
      <WalletProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: 'transparent' },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="claim/[id]" />
          <Stack.Screen name="onboarding" />
          <Stack.Screen name="dev-spike" options={{ headerShown: true, title: 'Development spike' }} />
        </Stack>
        <StatusBar style="dark" />
      </WalletProvider>
    </SafeAreaProvider>
  );
}
