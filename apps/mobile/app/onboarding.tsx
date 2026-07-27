import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';

import { useWallet } from '../context/WalletProvider';
import {
  AppHeader,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
  KeyboardScreen,
  RecipientChip,
  TextField,
} from '../components/design';
import { colors, radius, spacing } from '../theme';
import {
  registerUsername,
  startEmailVerification,
  completeEmailVerification,
} from '../lib/onboarding';
import { GOOGLE_UNAVAILABLE_NO_EMAIL_MESSAGE, socialAuthErrorMessage } from '../lib/socialAuth';

type Step = 'username' | 'email' | 'complete';

function redactEmail(email: string | null) {
  if (!email) return 'your email';
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 1)}•••@${domain}` : 'your email';
}

export default function OnboardingScreen() {
  const wallet = useWallet();
  const router = useRouter();
  const params = useLocalSearchParams<{ a?: string | string[]; t?: string | string[]; qaState?: string }>();
  const qaState = __DEV__ ? params.qaState : undefined;
  const [step, setStep] = useState<Step>(qaState === 'email' ? 'email' : qaState === 'complete' ? 'complete' : wallet.sessionUser?.username ? 'complete' : 'username');
  const [usernameInput, setUsernameInput] = useState(qaState ? '@tuan' : '');
  const [usernameBusy, setUsernameBusy] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState(qaState === 'email' ? 'alice@example.com' : '');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(qaState === 'email' ? 'a•••@example.com' : null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(qaState === 'complete' ? 'a•••@example.com' : null);
  const pathname = usePathname();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  // MB9: màn này chỉ có ý nghĩa SAU khi đã đăng nhập, nên nút Google chỉ hiện ở
  // đúng một trạng thái: user deep link thẳng vào /onboarding mà chưa đăng nhập
  // (khối "session required" bên dưới). Hiện nó ở bước chọn username/verify
  // email sẽ là mời user đăng nhập lại trong khi họ đã đăng nhập rồi.
  async function handleGoogleSignIn() {
    if (googleBusy) return;
    setGoogleError(null);
    setGoogleBusy(true);
    try {
      await wallet.signInWithGoogle(pathname);
    } catch (error) {
      // Màn này không có ô email ⇒ dùng bản copy không mời "continue with email".
      setGoogleError(socialAuthErrorMessage(error, GOOGLE_UNAVAILABLE_NO_EMAIL_MESSAGE));
    } finally {
      setGoogleBusy(false);
    }
  }

  const normalizedUsername = usernameInput.trim().replace(/^@/, '').toLowerCase();
  const usernameValid = /^[a-z0-9_]{3,20}$/.test(normalizedUsername);
  const displayUsername = wallet.sessionUser?.username ?? normalizedUsername;

  useEffect(() => {
    const aliasId = Array.isArray(params.a) ? params.a[0] : params.a;
    const token = Array.isArray(params.t) ? params.t[0] : params.t;
    if (!aliasId || !token) return;
    setStep('email');
    setSentTo((current) => current ?? 'your email');
    let active = true;
    setVerifyBusy(true);
    void completeEmailVerification(aliasId, token)
      .then((redacted) => {
        if (!active) return;
        setVerifiedEmail(redacted);
        setStep('complete');
      })
      .catch(() => {
        if (active) setVerifyError('That link could not be verified. Request a new link and try again.');
      })
      .finally(() => {
        if (active) setVerifyBusy(false);
      });
    return () => { active = false; };
  }, [params.a, params.t]);

  const usernameHelper = useMemo(() => {
    if (!usernameInput) return '3–20 lowercase letters, numbers, or underscores.';
    return usernameValid ? 'Format looks good · public and unique after server confirmation' : 'Use 3–20 lowercase letters, numbers, or underscores.';
  }, [usernameInput, usernameValid]);

  async function handleRegisterUsername() {
    setUsernameError(null);
    if (!usernameValid) {
      setUsernameError('Choose 3–20 lowercase letters, numbers, or underscores.');
      return;
    }
    setUsernameBusy(true);
    try {
      const username = await registerUsername(normalizedUsername);
      wallet.updateSessionUsername(username);
      // Email OTP used for Dynamic sign-in is already verified. Do not force
      // users through the separate private-alias email flow after choosing a
      // username. That flow remains reachable only from its verification link.
      setStep('complete');
    } catch {
      setUsernameError('That username could not be saved. It may be unavailable; check it and try again.');
    } finally {
      setUsernameBusy(false);
    }
  }

  async function handleSendVerification() {
    const value = emailInput.trim();
    setEmailError(null);
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      setEmailError('Enter a valid email address.');
      return;
    }
    setEmailBusy(true);
    try {
      setSentTo(await startEmailVerification(value));
    } catch {
      setEmailError('We couldn’t send the verification link. Check your connection and try again.');
    } finally {
      setEmailBusy(false);
    }
  }

  if (!wallet.sessionUser && !qaState) {
    return (
      <KeyboardScreen testID="onboarding-session-required">
        <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Set up profile" />
        <View style={styles.centeredStage}>
          <View style={styles.heroIcon}><IconGlyph name={wallet.sessionStatus === 'error' ? 'alert' : 'wallet'} size={34} /></View>
          <AppText style={styles.centerText} variant="display">Preparing your account</AppText>
          <AppText style={styles.centerText} tone="secondary">{wallet.sessionStatus === 'error' ? 'Your secure session could not be restored. No funds were moved.' : 'Finish sign-in and wallet preparation before choosing a username.'}</AppText>
          {googleError ? <InlineAlert message={googleError} title="Google sign-in unavailable" tone="warning" /> : null}
          {!wallet.isAuthenticated ? (
            <Button label="Continue with Google" loading={googleBusy} onPress={() => void handleGoogleSignIn()} />
          ) : null}
          {wallet.sessionStatus === 'error' ? <Button label="Try again" onPress={wallet.retrySessionExchange} variant="secondary" /> : null}
          <Button label="Back to Home" onPress={() => router.replace('/')} variant="ghost" />
        </View>
      </KeyboardScreen>
    );
  }

  if (step === 'complete') {
    return (
      <KeyboardScreen testID="onboarding-complete">
        <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => setStep('username')} />} title="All set" />
        <View style={styles.heroCopy}>
          <AppText variant="overline">Welcome</AppText>
          <AppText variant="display">You’re ready to receive</AppText>
          <AppText tone="secondary">Your @username is ready, and your verified email stays private.</AppText>
        </View>
        <GlassCard style={styles.completionCard}>
          <View style={styles.successIcon}><IconGlyph color={colors.successText} name="check" size={30} /></View>
          <AppText variant="display">{`@${displayUsername}`}</AppText>
          <AppText tone="secondary">{verifiedEmail ?? redactEmail(wallet.email)} · Verified</AppText>
          <AppText tone="secondary" variant="caption">USDC on Arc Testnet</AppText>
        </GlassCard>
        <View style={styles.flexSpacer} />
        <Button label="Go to Home" onPress={() => router.replace('/')} />
      </KeyboardScreen>
    );
  }

  if (step === 'username') {
    return (
      <KeyboardScreen testID="onboarding-username">
        <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />} title="Choose username" />
        <View style={styles.heroCopy}>
          <AppText variant="overline">Your public username</AppText>
          <AppText variant="display">Choose your @username</AppText>
          <AppText tone="secondary">People can use it to send you USDC.</AppText>
        </View>
        <TextField
          autoCapitalize="none"
          autoCorrect={false}
          error={usernameError ?? undefined}
          helper={usernameValid ? 'Available · public and unique' : usernameHelper}
          label="Username"
          onChangeText={setUsernameInput}
          placeholder="@username"
          value={usernameInput}
        />
        {normalizedUsername ? <RecipientChip detail="Your public username" label={`${normalizedUsername.charAt(0).toUpperCase() + normalizedUsername.slice(1)} · @${normalizedUsername}`} /> : null}
        <GlassCard style={styles.sentCard}>
          <View style={styles.mailIcon}><IconGlyph name="info" /></View>
          <View style={styles.flexCopy}>
            <AppText>Choose carefully</AppText>
            <AppText tone="secondary" variant="caption">Your username is public, so pick one you’ll want to keep.</AppText>
          </View>
        </GlassCard>
        <View style={styles.flexSpacer} />
        <Button disabled={!usernameValid} label="Continue" loading={usernameBusy} onPress={handleRegisterUsername} />
      </KeyboardScreen>
    );
  }

  return (
    <KeyboardScreen testID="onboarding-email">
      <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => wallet.sessionUser?.username ? router.back() : setStep('username')} />} title="Verify email" />
      <View style={styles.heroCopy}>
        <AppText variant="overline">Email verification</AppText>
        <AppText variant="display">Verify your email</AppText>
        <AppText tone="secondary">{sentTo ? `Open the link sent to ${sentTo}.` : 'We’ll send a private verification link.'}</AppText>
      </View>
      {!sentTo ? (
        <>
          <TextField autoCapitalize="none" autoCorrect={false} error={emailError ?? undefined} helper="The link expires after 30 minutes." keyboardType="email-address" label="Email" onChangeText={setEmailInput} placeholder="name@example.com" value={emailInput} />
          <View style={styles.flexSpacer} />
          <Button label="Send verification link" loading={emailBusy} onPress={handleSendVerification} />
        </>
      ) : (
        <>
          <RecipientChip detail="Verification link sent" icon="mail" label={sentTo} />
          <GlassCard style={styles.sentCard}>
            <View style={[styles.mailIcon, styles.mailIconInfo]}><IconGlyph name="mail" /></View>
            <View style={styles.flexCopy}>
              <AppText>Waiting for verification</AppText>
              <AppText tone="secondary" variant="caption">This screen updates automatically after you open the link.</AppText>
            </View>
          </GlassCard>
          <GlassCard style={styles.sentCard}>
            <View style={styles.mailIcon}><IconGlyph name="shield" /></View>
            <View style={styles.flexCopy}>
              <AppText>Your email stays private</AppText>
              <AppText tone="secondary" variant="caption">It isn’t shown on your public profile or in transaction data.</AppText>
            </View>
          </GlassCard>
          {verifyError ? <InlineAlert message={verifyError} tone="danger" /> : null}
          <View style={styles.flexSpacer} />
          <Button label="Check again" loading={verifyBusy} onPress={() => void wallet.retrySessionExchange()} />
          <Button label="Resend link" onPress={() => void handleSendVerification()} variant="ghost" />
        </>
      )}
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  centeredStage: { flex: 1, minHeight: 420, justifyContent: 'center', alignItems: 'center', gap: spacing[16] },
  centerText: { textAlign: 'center' },
  flexCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  heroCopy: { gap: spacing[12] },
  heroIcon: { width: 76, height: 76, borderRadius: radius.card, backgroundColor: colors.surfaceCardStrong, alignItems: 'center', justifyContent: 'center' },
  mailIcon: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  mailIconInfo: { backgroundColor: colors.infoTint },
  sentCard: { flexDirection: 'row', alignItems: 'center' },
  completionCard: { minHeight: 226, padding: spacing[20], gap: spacing[16], alignItems: 'flex-start', backgroundColor: colors.actionSoft },
  successIcon: { width: 64, height: 64, borderRadius: radius.card, backgroundColor: colors.successTint, alignItems: 'center', justifyContent: 'center' },
});
