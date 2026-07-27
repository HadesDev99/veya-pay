import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';

import { useWallet } from '../../context/WalletProvider';
import { socialAuthErrorMessage } from '../../lib/socialAuth';
import {
  fetchActivity,
  formatActivityAmount,
  isActivityClaimExpired,
  shortenAddress,
  type ActivityClaimStatus,
  type ActivityItem,
} from '../../lib/activity';
import { deriveNotifications, getReadIds } from '../../lib/notifications';
import { useNotificationPreferences } from '../../lib/notificationPreferences';
import { privateAlias, privateAmount, usePrivacyPreferences } from '../../lib/privacy';
import {
  AppScreen,
  AppHeader,
  AppText,
  BalanceCard,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
  TextField,
  TransactionRow,
} from '../../components/design';
import { colors, elevation, layout, radius, spacing, type StatusTone } from '../../theme';

type SignInStep = 'welcome' | 'email' | 'otp';
type SetupStepState = 'completed' | 'current' | 'pending' | 'error';

const OTP_RESEND_COOLDOWN_SECONDS = 42;

function SetupStep({
  label,
  state,
  detail,
  icon,
  loadingPresentation = false,
}: {
  label: string;
  state: SetupStepState;
  detail?: string;
  icon?: 'user' | 'wallet' | 'refresh';
  loadingPresentation?: boolean;
}) {
  const loadingState = loadingPresentation || state === 'current' || state === 'pending';
  const stateDetail = detail ?? (state === 'completed'
    ? 'Complete'
    : state === 'current'
      ? 'In progress'
      : state === 'error'
        ? 'Needs attention'
        : 'Up next');

  return (
    <View
      accessibilityLabel={`${label}. ${stateDetail}`}
      accessibilityLiveRegion={state === 'current' || state === 'error' ? 'polite' : 'none'}
      style={styles.setupStep}
    >
      <View style={[
        styles.setupStepMarker,
        state === 'completed' && styles.setupStepMarkerCompleted,
        state === 'current' && styles.setupStepMarkerCurrent,
        state === 'error' && styles.setupStepMarkerError,
      ]}>
        {loadingState ? <ActivityIndicator color={colors.actionPrimary} /> : null}
        {icon && state !== 'error' && !loadingState ? <IconGlyph name={icon} size={22} /> : null}
        {!icon && state === 'completed' ? <IconGlyph name="check" size={22} /> : null}
        {state === 'error' ? <IconGlyph color={colors.dangerText} name="alert" size={16} /> : null}
      </View>
      <View style={styles.flexCopy}>
        <View style={styles.setupStepHeader}>
          <AppText style={state !== 'completed' && state !== 'error' ? styles.setupStepLabelLoading : undefined}>{label}</AppText>
          {loadingState ? (
            <View style={styles.setupStepLoadingPill}>
              <ActivityIndicator color={colors.actionPrimary} size="small" />
              <AppText style={styles.setupStepLoadingPillText} variant="micro">Loading</AppText>
            </View>
          ) : null}
        </View>
        {!loadingState && (state === 'completed' || state === 'error') ? (
          <AppText tone={state === 'error' ? 'danger' : 'secondary'} variant="caption">
            {stateDetail}
          </AppText>
        ) : (
          <View style={styles.setupStepLoadingCopy}>
            <View style={styles.setupStepLoadingLineLong} />
            <View style={styles.setupStepLoadingLineShort} />
          </View>
        )}
      </View>
    </View>
  );
}

function redactEmail(email: string | null) {
  if (!email) return null;
  const [local, domain] = email.split('@');
  if (!domain) return 'Email verified';
  return `${local.slice(0, 1)}•••@${domain}`;
}

function formatUsdcAtomic(amount: bigint): string {
  const whole = amount / BigInt(1_000_000);
  const fraction = (amount % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole.toString()}.${fraction} USDC`;
}

function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

// Trùng logic hiển thị với app/(tabs)/activity.tsx — Home chỉ cần preview
// 3 dòng gần nhất nên giữ bản rút gọn tại chỗ thay vì tách shared helper.
const HOME_ACTIVITY_STATUS: Record<ActivityClaimStatus, { label: string; tone: StatusTone }> = {
  awaiting_deposit: { label: 'Processing', tone: 'info' },
  pending: { label: 'Waiting for recipient', tone: 'neutral' },
  claimed: { label: 'Received', tone: 'success' },
  expired: { label: 'Ready to refund', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'success' },
};

function homeActivityTitle(item: ActivityItem, hideSensitivePreviews: boolean): string {
  const alias = privateAlias(item.displayAlias, hideSensitivePreviews, 'recipient');
  if (item.kind === 'claim_sent') return item.status === 'refunded' ? 'Refund returned' : `To ${alias}`;
  if (item.kind === 'claim_received') return `From ${alias}`;
  if (item.kind === 'transfer_sent') return `To ${alias}`;
  return `From ${alias}`;
}

function homeActivityIncoming(item: ActivityItem): boolean {
  return item.kind === 'claim_received' || item.kind === 'transfer_received';
}

function homeActivityStatus(item: ActivityItem): { label: string; tone: StatusTone } {
  if (item.canRefund && isActivityClaimExpired(item)) return { label: 'Ready to refund', tone: 'warning' };
  if (item.status) return HOME_ACTIVITY_STATUS[item.status];
  return { label: 'Received', tone: 'success' };
}

export default function HomeScreen() {
  const wallet = useWallet();
  const router = useRouter();
  const { preferences: privacy } = usePrivacyPreferences();
  const { preferences: notificationPreferences } = useNotificationPreferences();
  const { qaState: routeQaState } = useLocalSearchParams<{ qaState?: string }>();
  // Truyền pathname hiện tại cho Dynamic để deep link quay lại đúng route, tránh
  // đẩy thêm stack expo-router (nháy màn hình iOS — docstring redirectPathname).
  const pathname = usePathname();
  const qaState: string | undefined = __DEV__ ? routeQaState : undefined;
  const qaBypassesSplash = Boolean(qaState && qaState !== 'splash');
  const qaHomeState = qaState === 'home-zero' || qaState === 'home-funded' || qaState === 'home-refund'
    ? qaState
    : null;
  const [signInStep, setSignInStep] = useState<SignInStep>('welcome');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  // Tách khỏi formError: formError được TextField email dùng làm `error` của
  // field, nhét lỗi Google vào đó sẽ hiện như "email sai" — sai ngữ cảnh.
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [resendConfirmation, setResendConfirmation] = useState<string | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);
  const otpInputRef = useRef<TextInput>(null);
  const [refundReady, setRefundReady] = useState<ActivityItem | null>(null);
  const [recentActivity, setRecentActivity] = useState<ActivityItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    if (!__DEV__) return;
    if (qaState === 'auth-email') setSignInStep('email');
    if (qaState === 'auth-otp') {
      setEmail('alice@example.com');
      setResendSeconds(42);
      setSignInStep('otp');
    }
    if (qaState === 'auth-welcome') setSignInStep('welcome');
    if (qaState === 'onboarding-username') router.replace('/onboarding');
    if (qaState === 'receive') router.replace('/receive?qaState=ready');
    if (qaState === 'profile') router.replace('/profile?qaState=ready');
    if (qaState === 'notification-settings') router.replace('/settings/notifications');
    if (qaState === 'privacy-settings') router.replace('/settings/privacy');
    if (qaState?.startsWith('send-')) router.replace(`/send?qaState=${qaState}`);
  }, [qaState, router]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = setTimeout(() => setResendSeconds((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendSeconds]);

  useEffect(() => {
    if (!wallet.isAuthenticated || wallet.sessionStatus !== 'ready') {
      setRefundReady(null);
      setRecentActivity([]);
      setUnreadNotifications(0);
      return;
    }
    let active = true;
    void fetchActivity().then(async (items) => {
      if (!active) return;
      setRefundReady(items.find((item) => item.kind === 'claim_sent' && item.canRefund && isActivityClaimExpired(item)) ?? null);
      setRecentActivity(items.slice(0, 3));
      const readIds = await getReadIds();
      if (!active) return;
      setUnreadNotifications(deriveNotifications(items, { preferences: notificationPreferences }).filter((item) => !readIds.has(item.id)).length);
    }).catch(() => {
      // Activity owns its own error state; Home does not turn an unavailable feed into a claim.
    });
    return () => { active = false; };
  }, [wallet.isAuthenticated, wallet.sessionStatus, notificationPreferences.paymentUpdates, notificationPreferences.expiryAndRefunds]);

  async function handleSendOtp() {
    const value = email.trim();
    setFormError(null);
    setResendConfirmation(null);
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      setFormError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      await wallet.sendOtp(value);
      setSignInStep('otp');
      setResendSeconds(OTP_RESEND_COOLDOWN_SECONDS);
    } catch {
      setFormError('We couldn’t send a code. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendOtp() {
    if (resendSeconds > 0 || resendBusy) return;
    setFormError(null);
    setResendConfirmation(null);
    setResendBusy(true);
    try {
      await wallet.resendOtp(email);
      setOtp('');
      setResendSeconds(OTP_RESEND_COOLDOWN_SECONDS);
      setResendConfirmation('A new code was sent.');
      otpInputRef.current?.focus();
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      setFormError(
        message.includes('rate') || message.includes('too many') || message.includes('429')
          ? 'Too many code requests. Wait a few minutes, then try again.'
          : 'We couldn’t request a new code. Try again or change your email.',
      );
    } finally {
      setResendBusy(false);
    }
  }

  async function handleVerifyOtp() {
    setFormError(null);
    if (!/^\d{6}$/.test(otp.trim())) {
      setFormError('Enter the 6-digit code.');
      return;
    }
    setBusy(true);
    try {
      await wallet.verifyOtp(otp);
    } catch {
      setFormError('That code could not be verified. Check it and try again.');
    } finally {
      setBusy(false);
    }
  }

  function handleChangeEmail() {
    setSignInStep('email');
    setOtp('');
    setFormError(null);
    setResendConfirmation(null);
    setResendSeconds(0);
  }

  // MB9: Google OAuth mở tab ngoài rồi deep link về app. Mọi lỗi (provider chưa
  // bật trên dashboard Dynamic, deeplink chưa whitelist, mất mạng) đều degrade
  // mềm thành InlineAlert chỉ về email OTP — không trắng màn hình, không crash.
  // User tự đóng tab OAuth ⇒ socialAuthErrorMessage trả null ⇒ không hiện alert.
  async function handleGoogleSignIn() {
    if (googleBusy) return;
    setGoogleError(null);
    setGoogleBusy(true);
    try {
      await wallet.signInWithGoogle(pathname);
    } catch (error) {
      setGoogleError(socialAuthErrorMessage(error));
    } finally {
      setGoogleBusy(false);
    }
  }

  if (qaState === 'splash' || (!qaBypassesSplash && !wallet.sdkLoaded && !wallet.sdkError)) {
    return (
      <AppScreen scroll={false} testID="app-splash">
        <View style={styles.splashStage}>
          <View style={styles.splashOrb}><IconGlyph name="wallet" size={44} /></View>
          <View style={styles.splashSpacer} />
          <AppText style={styles.centerText} variant="overline">VeyaPay</AppText>
          <AppText style={styles.centerText} variant="display">Send USDC to people, not wallet addresses.</AppText>
          <AppText style={styles.centerText} tone="secondary" variant="caption">Starting VeyaPay…</AppText>
          <View style={styles.splashTrack}><View style={styles.splashProgress} /></View>
          <View style={styles.splashSpacer} />
        </View>
      </AppScreen>
    );
  }

  if (!wallet.isAuthenticated && qaState !== 'wallet-prep' && !qaHomeState) {
    if (signInStep === 'email') {
      return (
        <AppScreen testID="auth-email-entry">
          <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => setSignInStep('welcome')} />} title="Sign in" />
          <View style={styles.heroCopy}>
            <AppText variant="overline">Email sign-in</AppText>
            <AppText variant="display">Enter your email</AppText>
            <AppText tone="secondary">We’ll send a 6-digit code to sign you in.</AppText>
          </View>
          <TextField
            autoCapitalize="none"
            autoCorrect={false}
            error={formError ?? undefined}
            helper="Use an email you can check now."
            keyboardType="email-address"
            label="Email"
            onChangeText={setEmail}
            placeholder="name@example.com"
            textContentType="emailAddress"
            value={email}
            visualFocused={!formError}
          />
          <GlassCard style={styles.privacyCard}>
            <View style={styles.iconBadge}><IconGlyph name="shield" size={22} /></View>
            <View style={styles.flexCopy}>
              <AppText>Your email stays private</AppText>
              <AppText tone="secondary" variant="caption">It’s used for sign-in and kept out of transaction data.</AppText>
            </View>
          </GlassCard>
          {googleError ? <InlineAlert message={googleError} tone="warning" title="Google sign-in unavailable" /> : null}
          <View style={styles.flexSpacer} />
          <Button disabled={googleBusy} label="Send code" loading={busy} onPress={handleSendOtp} />
          <Button
            label="Continue with Google"
            loading={googleBusy}
            onPress={() => void handleGoogleSignIn()}
            variant="secondary"
          />
          <Button label="Use another method" onPress={() => setSignInStep('welcome')} variant="ghost" />
        </AppScreen>
      );
    }

    if (signInStep === 'otp') {
      return (
        <AppScreen testID="auth-otp">
          <AppHeader leading={<IconButton icon="back" label="Change email" onPress={handleChangeEmail} />} title="Check your email" />
          <View style={styles.heroCopy}>
            <AppText variant="overline">Verification</AppText>
            <AppText variant="display">Enter your code</AppText>
            <AppText tone="secondary">We sent a 6-digit code to {redactEmail(email)}.</AppText>
          </View>
          <View style={styles.otpGroup}>
            <AppText variant="caption">6-digit code</AppText>
            <Pressable accessibilityLabel="6-digit verification code" accessibilityRole="button" onPress={() => otpInputRef.current?.focus()} style={styles.otpSlots}>
              {Array.from({ length: 6 }, (_, index) => (
                <View key={index} style={[styles.otpSlot, index === otp.length ? styles.otpSlotFocused : null]}>
                  <AppText variant="body">{otp[index] ?? ''}</AppText>
                </View>
              ))}
              <TextInput
                ref={otpInputRef}
                accessibilityLabel="Enter 6-digit verification code"
                autoComplete="one-time-code"
                keyboardType="number-pad"
                maxLength={6}
                onChangeText={(value) => setOtp(value.replace(/\D/g, ''))}
                style={styles.otpInput}
                textContentType="oneTimeCode"
                value={otp}
              />
            </Pressable>
            {formError ? <AppText accessibilityLiveRegion="polite" tone="danger" variant="supporting">{formError}</AppText> : null}
            {resendConfirmation ? <AppText accessibilityLiveRegion="polite" tone="success" variant="supporting">{resendConfirmation}</AppText> : null}
            <AppText tone="secondary" variant="supporting">{resendSeconds > 0 ? `Resend in 00:${String(resendSeconds).padStart(2, '0')}` : 'You can request a new code.'}</AppText>
          </View>
          <GlassCard style={styles.privacyCard}>
            <View style={styles.iconBadge}><IconGlyph name="mail" size={22} /></View>
            <View style={styles.flexCopy}>
              <AppText>Didn’t receive it?</AppText>
              <AppText adjustsFontSizeToFit minimumFontScale={0.92} numberOfLines={1} tone="secondary" variant="caption">Check spam, or resend when it’s available.</AppText>
            </View>
          </GlassCard>
          <View style={styles.flexSpacer} />
          <Button disabled={otp.length !== 6 || resendBusy} label="Verify and continue" loading={busy} onPress={handleVerifyOtp} />
          <Button
            disabled={resendSeconds > 0 || busy}
            label={resendSeconds > 0 ? `Resend in 00:${String(resendSeconds).padStart(2, '0')}` : 'Resend code'}
            loading={resendBusy}
            onPress={handleResendOtp}
            variant="secondary"
          />
          <Button label="Change email" onPress={handleChangeEmail} variant="ghost" />
        </AppScreen>
      );
    }

    return (
      <AppScreen testID="auth-welcome">
        <View style={styles.heroCopy}>
          <AppText variant="overline">Welcome to VeyaPay</AppText>
          <AppText variant="display">Send USDC without a wallet address.</AppText>
          <AppText tone="secondary">Use an email address or @username—even if they don’t have a wallet yet.</AppText>
        </View>
        <GlassCard style={styles.privacyCard}>
          <View style={styles.iconBadge}><IconGlyph name="shield" size={22} /></View>
          <View style={styles.flexCopy}>
            <AppText>Your email stays private</AppText>
              <AppText tone="secondary" variant="caption">It won’t appear in transaction data.</AppText>
          </View>
        </GlassCard>
        {wallet.sdkError ? <InlineAlert message="Sign-in could not start safely. Close and reopen VeyaPay, then try again." tone="danger" title="Sign-in unavailable" /> : null}
        {googleError ? <InlineAlert message={googleError} tone="warning" title="Google sign-in unavailable" /> : null}
        <View style={styles.flexSpacer} />
        <Button disabled={Boolean(wallet.sdkError)} label="Continue with Google" loading={googleBusy} onPress={() => void handleGoogleSignIn()} />
        <Button disabled={Boolean(wallet.sdkError) || googleBusy} label="Continue with email" onPress={() => setSignInStep('email')} variant="secondary" />
        <AppText style={styles.terms} tone="secondary" variant="caption">By continuing, you agree to the Arc Testnet demo terms.</AppText>
      </AppScreen>
    );
  }

  const setupReady = Boolean(qaHomeState) || wallet.status === 'ready'
    && wallet.sessionStatus === 'ready'
    && Boolean(wallet.sessionUser);

  if (qaState === 'wallet-prep' || !setupReady) {
    const failed = wallet.status === 'error' || wallet.sessionStatus === 'error';
    const loadingPresentation = !failed;
    const setupError = wallet.statusError ?? wallet.sessionError;
    const hasCanonicalWallet = Boolean(wallet.eoaAddress);
    const currentSetupLabel = wallet.sessionStatus === 'ready'
      ? 'Checking activity'
      : wallet.status === 'ready'
        ? 'Setting up your wallet'
        : 'Signed in';
    const setupSteps: Array<{ label: string; state: SetupStepState; detail: string; icon: 'user' | 'wallet' | 'refresh' }> = [
      { label: 'Signed in', state: 'completed', detail: 'Your VeyaPay account is ready.', icon: 'user' },
      {
        label: 'Setting up your wallet',
        state: wallet.status === 'error'
          ? 'error'
          : wallet.status === 'ready'
            ? 'completed'
            : 'current',
        detail: wallet.status === 'ready' ? 'Your wallet is ready.' : 'We’ll use the same wallet each time you sign in.',
        icon: 'wallet',
      },
      {
        label: 'Checking activity',
        state: wallet.sessionStatus === 'error'
          ? 'error'
          : wallet.sessionStatus === 'ready'
            ? 'completed'
            : wallet.status === 'ready'
              ? 'current'
              : 'pending',
        detail: wallet.sessionStatus === 'ready' ? 'Your latest activity is ready.' : 'We’ll pick up here if you come back later.',
        icon: 'refresh',
      },
    ];
    return (
      <AppScreen contentStyle={styles.setupScreen} testID="wallet-preparation">
        <AppHeader leading={<IconButton icon="back" label="Sign out" onPress={() => void wallet.logout()} />} title="Setting up wallet" />
        <View style={styles.setupContent}>
          <View style={styles.setupLoadingHeader}>
            <View style={styles.setupLoadingOrb}>
              {failed ? <IconGlyph color={colors.dangerText} name="alert" size={28} /> : <ActivityIndicator color={colors.actionPrimary} size="large" />}
            </View>
            <View style={styles.setupLoadingCopy}>
              <AppText variant="overline">Wallet setup</AppText>
              <AppText variant="display">{failed ? 'Wallet needs attention' : 'Setting up your wallet'}</AppText>
              <AppText tone="secondary">{failed ? 'We couldn’t restore your wallet safely. Your funds were not moved.' : 'We’re setting up your wallet so you can send and receive USDC.'}</AppText>
            </View>
          </View>
          {!failed ? (
            <>
              <View style={styles.setupLoadingTrack}>
                <View style={styles.setupLoadingTrackFill} />
              </View>
            <View style={styles.setupLoadingStatusRow}>
              <View style={styles.setupLoadingStatusDot} />
              <AppText tone="secondary" variant="caption">
                {currentSetupLabel}
              </AppText>
            </View>
            </>
          ) : null}
        </View>
        {loadingPresentation ? null : (
          setupError ? (
            <InlineAlert
              message={setupError}
              title="Account setup detail"
              tone="danger"
            />
          ) : null
        )}
        <View style={styles.flexSpacer} />
        {failed ? (
          <>
            {wallet.status === 'error' ? (
              <Button label="Sign out and try again" onPress={() => void wallet.logout()} />
            ) : (
              <Button label="Try again" onPress={wallet.retrySessionExchange} />
            )}
          </>
        ) : null}
      </AppScreen>
    );
  }

  const qaUsername = qaHomeState ? 'tuan' : null;
  const username = qaUsername ?? wallet.sessionUser?.username;
  const needsOnboarding = !username;
  const visibleBalance = qaHomeState === 'home-zero'
    ? BigInt(0)
    : qaHomeState === 'home-funded'
      ? BigInt(80_000_000)
      : qaHomeState === 'home-refund'
        ? BigInt(55_000_000)
        : wallet.balanceAtomic;
  const qaRefundFixture = qaHomeState === 'home-refund'
    ? { amount: '25.00', displayAlias: 'a•••@example.com' }
    : null;
  const refundAmount = refundReady
    ? formatActivityAmount(refundReady.amountAtomic)
    : qaRefundFixture?.amount;
  const refundDisplayAlias = refundReady
    ? refundReady.displayAlias
      ?? (refundReady.counterpartyAddress ? shortenAddress(refundReady.counterpartyAddress) : 'recipient')
    : qaRefundFixture?.displayAlias;
  const refundAmountLabel = refundAmount
    ? privateAmount(`${refundAmount} USDC`, privacy.hideBalance)
    : 'USDC payment';
  const refundAliasLabel = privateAlias(refundDisplayAlias, privacy.hideSensitivePreviews);
  const showRefund = Boolean(refundReady || qaRefundFixture);
  const zeroBalance = visibleBalance === BigInt(0) && !showRefund;
  const showFunded = !zeroBalance && !showRefund;
  const displayName = username ? username.charAt(0).toUpperCase() + username.slice(1) : 'Tuan';
  const avatarLabel = qaHomeState ? 'TN' : (username?.slice(0, 2) ?? 'VP').toUpperCase();
  return (
    <AppScreen contentStyle={styles.homeContent} testID="home-overview">
      <View style={styles.homeHeader}>
        <Pressable accessibilityLabel="Open profile" accessibilityRole="button" onPress={() => router.push('/profile')} style={styles.avatar}>
          <AppText variant="supporting">{avatarLabel}</AppText>
        </Pressable>
        <AppText style={styles.flexCopy} variant="section">{zeroBalance ? 'Welcome' : greetingForNow()}, {displayName}</AppText>
        <View>
          <IconButton
            icon="bell"
            label={unreadNotifications > 0 ? `Notifications, ${unreadNotifications} unread` : 'Notifications'}
            onPress={() => router.push('/notifications')}
          />
          {unreadNotifications > 0 ? (
            <View style={styles.notificationBadge}>
              <AppText style={styles.notificationBadgeText} variant="micro">{unreadNotifications > 9 ? '9+' : unreadNotifications}</AppText>
            </View>
          ) : null}
        </View>
      </View>

      {needsOnboarding ? (
        <InlineAlert
          action={<Pressable accessibilityLabel="Continue profile setup" accessibilityRole="button" onPress={() => router.push('/onboarding')} style={styles.inlineAction}><AppText variant="caption">Continue setup</AppText></Pressable>}
          message="Choose a public @username before receiving person-to-person payments."
          title="Finish your profile"
          tone="warning"
        />
      ) : null}

      <BalanceCard
        amount={privacy.hideBalance ? '•••••• USDC' : visibleBalance === null ? '— USDC' : formatUsdcAtomic(visibleBalance)}
        loading={qaHomeState ? false : wallet.balanceLoading}
      />
      {wallet.balanceError && !qaHomeState ? <InlineAlert message={wallet.balanceError} tone="warning" title="Balance unavailable" /> : null}

      {zeroBalance ? (
        <>
          <GlassCard style={styles.walletReadyCard}>
            <View style={styles.iconBadge}><IconGlyph name="qr" size={22} /></View>
            <View style={styles.flexCopy}>
              <AppText>Your wallet is ready</AppText>
              <AppText tone="secondary" variant="caption">Share your @username to receive USDC.</AppText>
            </View>
          </GlassCard>
          <View style={styles.quickActions}>
            <Pressable accessibilityLabel="Receive USDC" accessibilityRole="button" onPress={() => router.push('/receive')} style={styles.quickAction}>
              <View style={styles.quickActionIcon}><IconGlyph name="qr" size={22} /></View>
              <AppText variant="caption">Receive</AppText>
            </Pressable>
            <Pressable accessibilityLabel="Add USDC" accessibilityRole="button" onPress={() => router.push('/add-money')} style={styles.quickAction}>
              <View style={styles.quickActionIcon}><IconGlyph name="plus" size={22} /></View>
              <AppText variant="caption">Add</AppText>
            </Pressable>
          </View>
          <View style={styles.flexSpacer} />
          <Button label="Share profile" onPress={() => router.push('/receive')} />
        </>
      ) : null}

      {showRefund ? (
        <>
          <InlineAlert message="A payment expired. You can refund it now." tone="warning" />
          <GlassCard style={styles.refundCard}>
            <View style={styles.refundHeading}>
              <View style={[styles.iconBadge, styles.refundIcon]}><IconGlyph color={colors.warningText} name="alert" size={22} /></View>
              <View style={styles.flexCopy}>
                <AppText>{refundAmountLabel} · Ready to refund</AppText>
                <AppText tone="secondary" variant="caption">Payment to {refundAliasLabel} has expired.</AppText>
              </View>
            </View>
            <AppText tone="danger" variant="overline">Expired</AppText>
          </GlassCard>
          <View style={styles.flexSpacer} />
          <Button label="Review refund" onPress={() => refundReady ? router.push({ pathname: '/refund/[id]', params: { id: refundReady.id, chainClaimId: refundReady.chainClaimId ?? '', amountAtomic: refundReady.amountAtomic } }) : undefined} />
        </>
      ) : null}

      {showFunded ? (
        <>
          <View style={styles.quickActions}>
            <Pressable accessibilityLabel="Send USDC" accessibilityRole="button" onPress={() => router.push('/send')} style={styles.primaryAction}>
              <View style={styles.primaryActionIcon}><IconGlyph color={colors.actionOnPrimary} name="send" size={22} /></View>
              <AppText style={{ color: colors.actionOnPrimary }} variant="caption">Send</AppText>
            </Pressable>
            <Pressable accessibilityLabel="Receive USDC" accessibilityRole="button" onPress={() => router.push('/receive')} style={styles.quickAction}>
              <View style={styles.quickActionIcon}><IconGlyph name="qr" size={22} /></View>
              <AppText variant="caption">Receive</AppText>
            </Pressable>
            <Pressable accessibilityLabel="Add USDC" accessibilityRole="button" onPress={() => router.push('/add-money')} style={styles.quickAction}>
              <View style={styles.quickActionIcon}><IconGlyph name="plus" size={22} /></View>
              <AppText variant="caption">Add</AppText>
            </Pressable>
          </View>
          <View style={styles.sectionHeading}>
            <AppText variant="section">Recent activity</AppText>
            <Pressable accessibilityLabel="See all activity" accessibilityRole="button" hitSlop={8} onPress={() => router.push('/activity')} style={styles.sectionAction}><AppText tone="secondary" variant="caption">See all</AppText></Pressable>
          </View>
          {qaHomeState === 'home-funded' ? (
            <TransactionRow amount={privateAmount('+25.00 USDC', privacy.hideBalance)} direction="wallet" status="Received" subtitle={privateAlias('m•••@example.com', privacy.hideSensitivePreviews)} title={privacy.hideSensitivePreviews ? 'From recipient' : 'From Minh'} tone="success" />
          ) : recentActivity.length === 0 ? (
            <GlassCard style={styles.emptyCard}>
              <View style={styles.iconBadge}><IconGlyph name="activity" /></View>
              <AppText>No activity yet</AppText>
              <AppText tone="secondary" variant="caption">Confirmed payments will appear here.</AppText>
            </GlassCard>
          ) : recentActivity.map((item) => {
            const status = homeActivityStatus(item);
            const incoming = homeActivityIncoming(item);
            return (
              <TransactionRow
                key={`${item.kind}-${item.id}`}
                amount={privateAmount(`${incoming ? '+' : '−'}${formatActivityAmount(item.amountAtomic)} USDC`, privacy.hideBalance)}
                direction={incoming ? 'receive' : 'send'}
                onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: item.id, kind: item.kind } })}
                status={status.label}
                subtitle={privacy.hideSensitivePreviews ? undefined : item.counterpartyAddress ? shortenAddress(item.counterpartyAddress) : new Date(item.createdAt).toLocaleDateString()}
                title={homeActivityTitle(item, privacy.hideSensitivePreviews)}
                tone={status.tone}
              />
            );
          })}
        </>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.surfaceCardStrong, alignItems: 'center', justifyContent: 'center', ...elevation.control },
  centeredStage: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing[16], paddingBottom: 80 },
  centerText: { textAlign: 'center' },
  emptyCard: { alignItems: 'flex-start' },
  flexCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  headerRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  heroCopy: { gap: spacing[12] },
  homeContent: { paddingTop: 7, paddingBottom: layout.tabBarContentInset },
  homeHeader: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing[12], marginBottom: spacing[4] },
  iconBadge: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  inlineAction: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  homeHeaderAction: { width: 44 },
  notificationBadge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: radius.pill, backgroundColor: colors.dangerSolid, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.canvas },
  notificationBadgeText: { color: colors.actionOnPrimary, fontFamily: 'PlusJakartaSans-Bold' },
  otpGroup: { width: '100%', gap: spacing[8] },
  otpInput: { ...StyleSheet.absoluteFill, opacity: 0.02, color: 'transparent' },
  otpSlot: { flex: 1, minWidth: 44, height: 56, borderRadius: radius.control, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceControl, alignItems: 'center', justifyContent: 'center' },
  otpSlotFocused: { borderWidth: 2, borderColor: colors.actionPrimary },
  otpSlots: { width: '100%', flexDirection: 'row', gap: spacing[8], minHeight: 56 },
  privacyCard: { flexDirection: 'row', alignItems: 'center' },
  primaryAction: { flex: 1, height: 92, padding: spacing[12], borderRadius: radius.card, backgroundColor: colors.actionPrimary, alignItems: 'center', gap: spacing[8], ...elevation.floating },
  primaryActionIcon: { width: 36, height: 36, borderRadius: radius.control, borderWidth: 1, borderColor: colors.border, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  quickAction: { flex: 1, height: 92, padding: spacing[12], borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceCard, alignItems: 'center', gap: spacing[8], ...elevation.control },
  quickActionIcon: { width: 36, height: 36, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  quickActions: { minHeight: 92, flexDirection: 'row', alignItems: 'stretch', gap: spacing[8] },
  walletReadyCard: { height: 76, padding: spacing[16], flexDirection: 'row', alignItems: 'center' },
  refundCard: { height: 122, padding: spacing[16] },
  refundHeading: { height: 62, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  refundIcon: { backgroundColor: colors.warningTint },
  sectionHeading: { height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionAction: { height: 28, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  splashStage: { flex: 1, width: '100%', alignItems: 'center', gap: spacing[16] },
  splashSpacer: { flex: 1, width: '100%' },
  splashOrb: { width: 116, height: 116, borderRadius: radius.pill, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  splashTrack: { width: 180, height: 6, borderRadius: radius.pill, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.actionSoft, ...elevation.control },
  splashProgress: { width: 108, height: 6, marginLeft: -1, marginTop: -1, borderRadius: radius.pill, backgroundColor: colors.actionPrimary },
  setupContent: { gap: spacing[12] },
  setupScreen: { paddingBottom: layout.tabBarContentInset },
  setupLoadingCopy: { flex: 1, minWidth: 0, gap: spacing[8] },
  setupLoadingDot: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: colors.actionPrimary },
  setupLoadingHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing[16] },
  setupLoadingOrb: { width: 72, height: 72, borderRadius: radius.card, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  setupLoadingPill: { flexDirection: 'row', alignItems: 'center', gap: spacing[4], paddingHorizontal: spacing[8], height: 26, borderRadius: radius.pill, backgroundColor: colors.actionSoft },
  setupLoadingPillText: { color: colors.actionPrimary },
  setupLoadingTrack: { height: 8, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.actionSoft, borderWidth: 1, borderColor: colors.border },
  setupLoadingTrackFill: { width: '58%', height: '100%', borderRadius: radius.pill, backgroundColor: colors.actionPrimary },
  setupLoadingStatusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[8] },
  setupLoadingStatusDot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.actionPrimary },
  setupStep: { width: '100%', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  setupStepMarker: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  setupStepMarkerCompleted: { backgroundColor: colors.actionSoft },
  setupStepMarkerCurrent: { backgroundColor: colors.actionSoft },
  setupStepMarkerError: { backgroundColor: colors.dangerTint },
  setupStepHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[8] },
  setupStepLabelLoading: { color: colors.textSecondary },
  setupStepLoadingCopy: { gap: spacing[8], marginTop: spacing[4] },
  setupStepLoadingDot: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: colors.actionPrimary },
  setupStepLoadingLineLong: { width: '72%', height: 12, borderRadius: radius.pill, backgroundColor: colors.actionSoft },
  setupStepLoadingLineShort: { width: '46%', height: 10, borderRadius: radius.pill, backgroundColor: colors.actionSoft },
  setupStepLoadingPill: { flexDirection: 'row', alignItems: 'center', gap: spacing[4], paddingHorizontal: spacing[8], height: 26, borderRadius: radius.pill, backgroundColor: colors.actionSoft },
  setupStepLoadingPillText: { color: colors.actionPrimary },
  setupStepCard: {},
  setupSteps: { width: '100%', gap: spacing[16] },
  terms: { textAlign: 'center' },
  walletHero: { width: 84, height: 84, borderRadius: radius.card, backgroundColor: colors.surfaceCardStrong, alignItems: 'center', justifyContent: 'center', ...elevation.card },
});
