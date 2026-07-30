import {
  AppState,
  Linking,
  Platform,
  StyleSheet,
  View,
  type AppStateStatus,
} from 'react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as ScreenCapture from 'expo-screen-capture';

import {
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconGlyph,
} from './design';
import { useWallet } from '../context/WalletProvider';
import {
  authenticateLocalUnlock,
  isLocalUnlockAvailable,
  shouldRelockAfterBackground,
  type LocalUnlockOutcome,
} from '../lib/localUnlock';
import { colors, radius, spacing } from '../theme';

type LockedPresentation = 'prompting' | 'cancelled' | 'unavailable';

const SCREEN_CAPTURE_KEY = 'veyapay-local-unlock';

export function LocalUnlockGate({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const sessionId = wallet.sessionUser?.id ?? null;
  const sessionResolving = wallet.isAuthenticated
    && wallet.sessionStatus !== 'ready'
    && wallet.sessionStatus !== 'error';
  const validSession = wallet.isAuthenticated
    && wallet.sessionStatus === 'ready'
    && sessionId !== null;
  const [unlocked, setUnlocked] = useState(false);
  const [localUnlockAvailable, setLocalUnlockAvailable] = useState<boolean | null>(null);
  const [presentation, setPresentation] = useState<LockedPresentation>('prompting');
  const promptInFlightRef = useRef(false);
  const autoPromptedRef = useRef(false);
  const activeSessionRef = useRef<string | null>(null);
  const backgroundedAtRef = useRef<number | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  const authenticate = useCallback(async () => {
    if (promptInFlightRef.current) return;
    promptInFlightRef.current = true;
    setPresentation('prompting');
    const outcome: LocalUnlockOutcome = await authenticateLocalUnlock();
    promptInFlightRef.current = false;

    if (outcome === 'unlocked') {
      setUnlocked(true);
      return;
    }
    setUnlocked(false);
    setPresentation(outcome);
  }, []);

  useEffect(() => {
    if (!validSession || !sessionId) {
      activeSessionRef.current = null;
      autoPromptedRef.current = false;
      backgroundedAtRef.current = null;
      setUnlocked(false);
      setLocalUnlockAvailable(null);
      setPresentation('prompting');
      return;
    }
    if (activeSessionRef.current !== sessionId) {
      activeSessionRef.current = sessionId;
      autoPromptedRef.current = false;
      backgroundedAtRef.current = null;
      setUnlocked(false);
      setLocalUnlockAvailable(null);
      setPresentation('prompting');
    }
  }, [sessionId, validSession]);

  useEffect(() => {
    if (!validSession || !sessionId) return;
    let active = true;
    void isLocalUnlockAvailable().then((available) => {
      if (!active) return;
      setLocalUnlockAvailable(available);
      if (!available) setUnlocked(true);
    });
    return () => {
      active = false;
    };
  }, [sessionId, validSession]);

  useEffect(() => {
    if (!validSession || localUnlockAvailable !== true || unlocked || autoPromptedRef.current) return;
    autoPromptedRef.current = true;
    void authenticate();
  }, [authenticate, localUnlockAvailable, unlocked, validSession]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;

      if (promptInFlightRef.current) return;
      if (nextState === 'background') {
        backgroundedAtRef.current = Date.now();
        return;
      }
      if (nextState !== 'active' || previousState === 'active') return;

      const shouldRelock = validSession
        && unlocked
        && shouldRelockAfterBackground(backgroundedAtRef.current, Date.now());
      backgroundedAtRef.current = null;
      if (!shouldRelock) return;

      setUnlocked(false);
      setPresentation('prompting');
      autoPromptedRef.current = false;
    });
    return () => subscription.remove();
  }, [unlocked, validSession]);

  useEffect(() => {
    if (!validSession) return;
    if (Platform.OS === 'ios') {
      void ScreenCapture.enableAppSwitcherProtectionAsync(0.9).catch(() => undefined);
      return () => {
        void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => undefined);
      };
    }
    if (Platform.OS === 'android') {
      void ScreenCapture.preventScreenCaptureAsync(SCREEN_CAPTURE_KEY).catch(() => undefined);
      return () => {
        void ScreenCapture.allowScreenCaptureAsync(SCREEN_CAPTURE_KEY).catch(() => undefined);
      };
    }
    return;
  }, [validSession]);

  if (sessionResolving || (validSession && localUnlockAvailable === null)) {
    return (
      <AppScreen contentStyle={styles.screen} scroll={false} testID="local-unlock-session-check">
        <View style={styles.hero}>
          <AppText variant="overline">Local unlock</AppText>
          <AppText variant="display">
            {sessionResolving ? 'Checking your session' : 'Checking device unlock'}
          </AppText>
          <AppText tone="secondary">
            {sessionResolving
              ? 'VeyaPay is confirming your session before showing balance and activity.'
              : 'VeyaPay is checking whether this device can protect your balance and activity.'}
          </AppText>
        </View>
        <View style={styles.flex} />
        <Button
          disabled
          label={sessionResolving ? 'Checking session…' : 'Checking device…'}
          loading
          onPress={() => undefined}
        />
      </AppScreen>
    );
  }

  if (!validSession || unlocked) return children;

  const signOut = () => void wallet.logout();

  return (
    <AppScreen contentStyle={styles.screen} scroll={false} testID={`local-unlock-${presentation}`}>
      <View style={styles.hero}>
        <AppText variant="overline">Local unlock</AppText>
        <AppText variant="display">
          {presentation === 'unavailable' ? 'Face ID unavailable' : 'Unlock VeyaPay'}
        </AppText>
        <AppText tone="secondary">
          {presentation === 'prompting'
            ? 'Use Face ID or your device passcode to continue. Your balance and activity stay hidden while VeyaPay is locked.'
            : presentation === 'cancelled'
              ? 'Device authentication didn’t complete. Try again when you’re ready.'
              : 'Your device couldn’t use device authentication. Sign in again to verify it’s you; no payment action was submitted.'}
        </AppText>
      </View>

      {presentation !== 'unavailable' ? (
        <GlassCard style={styles.statusCard}>
          <View style={styles.statusIcon}>
            <IconGlyph name="shield" size={22} />
          </View>
          <View style={styles.statusCopy}>
            <AppText>
              {presentation === 'prompting' ? 'Waiting for device authentication' : 'Still locked'}
            </AppText>
            <AppText tone="secondary" variant="caption">
              {presentation === 'prompting'
                ? 'The system prompt controls Face ID and device passcode.'
                : 'No sensitive information was shown.'}
            </AppText>
          </View>
        </GlassCard>
      ) : null}

      <View style={styles.flex} />

      {presentation === 'prompting' ? (
        <>
          <Button disabled label="Waiting for device unlock…" onPress={() => undefined} />
          <Button label="Sign out" onPress={signOut} variant="ghost" />
        </>
      ) : presentation === 'cancelled' ? (
        <>
          <Button label="Unlock VeyaPay" onPress={() => void authenticate()} />
          <Button label="Sign out" onPress={signOut} variant="ghost" />
        </>
      ) : (
        <>
          <Button label="Sign in again" onPress={signOut} />
          <Button
            label="Open device settings"
            onPress={() => void Linking.openSettings().catch(() => undefined)}
            variant="secondary"
          />
          <AppText style={styles.noBypass} tone="secondary" variant="caption">
            No bypass is allowed when device authentication is unavailable or locked out.
          </AppText>
        </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: spacing[20] },
  hero: { gap: spacing[12] },
  statusCard: {
    minHeight: 94,
    padding: spacing[16],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[12],
  },
  statusIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.control,
    backgroundColor: colors.actionSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  flex: { flex: 1 },
  noBypass: { textAlign: 'center' },
});
