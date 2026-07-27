import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import type { Hex } from 'viem';

import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  FadeSlideIn,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
  KeyboardScreen,
  ProcessingPulse,
  StatusPill,
  SuccessEmphasis,
  TextField,
} from '../../components/design';
import { ARCSCAN_TX_URL } from '../../circle';
import { useWallet } from '../../context/WalletProvider';
import {
  authorizeClaim,
  emailLooksMismatched,
  fetchClaim,
  formatUsdcAmount,
  isClaimExpired,
  verifyRecipient,
  type ClaimData,
} from '../../lib/claim';
import { socialAuthErrorMessage } from '../../lib/socialAuth';
import { colors, elevation, monoText, motion, radius, spacing } from '../../theme';

type LoadState = 'loading' | 'ready' | 'error';
type ClaimStage = 'invitation' | 'identity' | 'preparing' | 'receipt' | 'terminal';

const statusCopy: Record<ClaimData['status'], string> = {
  awaiting_deposit: 'Waiting for sender',
  pending: 'Ready to receive',
  claimed: 'Received',
  expired: 'Expired',
  refunded: 'Refunded',
};

function formatExpiry(expiresAt: string) {
  const date = new Date(expiresAt);
  const delta = date.getTime() - Date.now();
  const hours = Math.max(0, Math.ceil(delta / 3_600_000));
  return { absolute: date.toLocaleString(), relative: hours > 0 ? `About ${hours}h left` : 'Expired' };
}

function shortHash(value: string) {
  return value.length > 16 ? `${value.slice(0, 10)}…${value.slice(-6)}` : value;
}

// MB9 fix: sau khi Google OAuth deep link quay lại app, màn claim remount ở
// `/claim/<id>` KHÔNG kèm query — redirectPathname chỉ mang PATH (usePathname()
// của expo-router bỏ query), nên `token` của useLocalSearchParams biến mất và
// màn hình rơi vào nhánh "thiếu token": alert đỏ, nút disabled, claimPayment
// early-return. Cache token theo claim id ở module scope (sống ngoài vòng đời
// component, đủ để sống qua remount) rồi đọc lại khi params thiếu.
//
// KHÔNG BAO GIỜ nối `?token=` vào redirectPathname để "giữ" nó: token là
// capability nhận tiền của claim; đưa nó vào URL OAuth là đẩy nó qua browser
// history, Referer và log của provider. Cache in-memory là cách giữ token mà
// không rời khỏi tiến trình app.
const claimTokenCache = new Map<string, string>();

export default function ClaimScreen() {
  const { id, token, qaState: routeQaState } = useLocalSearchParams<{
    id?: string;
    token?: string;
    qaState?: string;
  }>();
  const qaState = __DEV__ ? routeQaState : undefined;
  const router = useRouter();
  // Deep link quay lại ĐÚNG màn claim đang mở (không phải '/'), nếu không user
  // về Home và mất context lời mời đang nhận. CHỈ path — token không bao giờ
  // được gắn vào đây (xem claimTokenCache).
  const pathname = usePathname();
  // Token hiệu lực cho màn này: param khi link còn query, ngược lại đọc lại từ
  // cache (đường quay về sau OAuth). Mọi nhánh phía dưới PHẢI dùng biến này,
  // không dùng `token` trực tiếp.
  const claimToken = token ?? (id ? claimTokenCache.get(id) : undefined) ?? null;
  useEffect(() => {
    if (id && token) claimTokenCache.set(id, token);
  }, [id, token]);
  const wallet = useWallet();
  const actionLock = useRef(false);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [claim, setClaim] = useState<ClaimData | null>(null);
  const [stage, setStage] = useState<ClaimStage>('invitation');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [recipientAuthToken, setRecipientAuthToken] = useState<string | null>(null);
  const [settlementTxHash, setSettlementTxHash] = useState<Hex | null>(null);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [loadingAction, setLoadingAction] = useState(false);
  // MB9: tách khỏi actionError vì actionError đang được dùng làm `error` của
  // TextField email/OTP ở stage identity.
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  async function loadClaim(claimId: string) {
    setLoadState('loading');
    setLoadError(null);
    try {
      const next = await fetchClaim(claimId);
      setClaim(next);
      if (next.status === 'claimed') {
        setSettlementTxHash(next.settlementTxHash);
        setStage('receipt');
      } else if (next.status === 'expired' || next.status === 'refunded' || isClaimExpired(next)) {
        setStage('terminal');
      } else {
        setStage('invitation');
      }
      setLoadState('ready');
    } catch (err) {
      setLoadError('This invitation is unavailable or its current status could not be checked.');
      setLoadState('error');
    }
  }

  useEffect(() => {
    if (qaState?.startsWith('claim-')) {
      const terminal = qaState === 'claim-terminal';
      const receipt = qaState === 'claim-receipt';
      setClaim({
        status: terminal ? 'refunded' : receipt ? 'claimed' : 'pending',
        amountAtomic: '25000000',
        aliasType: 'email',
        redactedAlias: 'a•••@example.com',
        expiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
        settlementTxHash: receipt ? ('0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef' as Hex) : null,
        chainClaimId: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef' as Hex,
      });
      setStage(
        receipt
          ? 'receipt'
          : terminal
            ? 'terminal'
            : qaState === 'claim-preparing'
              ? 'preparing'
              : qaState === 'claim-mismatch'
                ? 'identity'
                : 'invitation',
      );
      setLoadState('ready');
      return;
    }
    if (id) void loadClaim(id);
    else {
      setLoadError('This invitation link is incomplete.');
      setLoadState('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, qaState]);

  async function sendOtp() {
    if (actionLock.current || !email.trim()) return;
    actionLock.current = true;
    setLoadingAction(true);
    setActionError(null);
    try {
      await wallet.sendOtp(email.trim());
      setOtpSent(true);
    } catch (err) {
      setActionError('We could not send a verification code. Check the email and try again.');
    } finally {
      actionLock.current = false;
      setLoadingAction(false);
    }
  }

  async function verifyOtp() {
    if (actionLock.current || !otp.trim()) return;
    actionLock.current = true;
    setLoadingAction(true);
    setActionError(null);
    try {
      await wallet.verifyOtp(otp.trim());
    } catch (err) {
      setActionError('That code could not be verified. Check it and try again.');
    } finally {
      actionLock.current = false;
      setLoadingAction(false);
    }
  }

  async function resendOtp() {
    if (actionLock.current || !email.trim()) return;
    actionLock.current = true;
    setLoadingAction(true);
    setActionError(null);
    try {
      await wallet.resendOtp(email);
      setOtp('');
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      setActionError(
        message.includes('rate') || message.includes('too many') || message.includes('429')
          ? 'Too many code requests. Wait a few minutes, then try again.'
          : 'We could not request a new code. Try again or change the email.',
      );
    } finally {
      actionLock.current = false;
      setLoadingAction(false);
    }
  }

  // MB9: Google login ở stage identity. Thành công thì auth.authenticatedUser đổi
  // ⇒ nhánh `!wallet.isAuthenticated` bên dưới tự nhường chỗ cho stage preparing,
  // đúng như sau verifyOtp. actionLock dùng chung với OTP để không mở song song
  // 2 luồng đăng nhập.
  async function signInWithGoogle() {
    if (actionLock.current || googleBusy) return;
    actionLock.current = true;
    setGoogleBusy(true);
    setGoogleError(null);
    try {
      await wallet.signInWithGoogle(pathname);
    } catch (error) {
      setGoogleError(socialAuthErrorMessage(error));
    } finally {
      actionLock.current = false;
      setGoogleBusy(false);
    }
  }

  async function claimPayment() {
    if (!id || !claimToken || !wallet.smartAccount || actionLock.current) return;
    actionLock.current = true;
    setLoadingAction(true);
    setActionError(null);
    setStage('preparing');
    try {
      let authToken = recipientAuthToken;
      if (!authToken) {
        authToken = await verifyRecipient(id, claimToken);
        setRecipientAuthToken(authToken);
      }
      const result = await authorizeClaim({
        id,
        recipientAuthToken: authToken,
        account: wallet.smartAccount,
      });
      setSettlementTxHash(result.settlementTxHash);
      setClaim((current) =>
        current
          ? { ...current, status: 'claimed', settlementTxHash: result.settlementTxHash }
          : current,
      );
      setStage('receipt');
    } catch (err) {
      setActionError('We could not complete the claim. Your payment was not affected — try again.');
      setStage('identity');
    } finally {
      actionLock.current = false;
      setLoadingAction(false);
    }
  }

  if (loadState !== 'ready' || !claim) {
    return (
      <AppScreen>
        <AppHeader
          leading={<IconButton icon="back" label="Close invitation" onPress={() => router.replace('/')} />}
          title="Claim payment"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Payment invitation</AppText>
          <AppText variant="display">
            {loadState === 'loading' ? 'Opening your invitation' : 'We could not open this invitation'}
          </AppText>
          <AppText tone="secondary">
            {loadState === 'loading'
              ? 'Checking the current payment status…'
              : 'Ask the sender for a fresh VeyaPay invitation link.'}
          </AppText>
        </View>
        {loadError ? <InlineAlert message={loadError} tone="danger" /> : null}
        {loadState === 'error' && id ? (
          <Button label="Try again" onPress={() => loadClaim(id)} variant="secondary" />
        ) : null}
      </AppScreen>
    );
  }

  const amount = `${formatUsdcAmount(claim.amountAtomic)} USDC`;
  const expiry = formatExpiry(claim.expiresAt);
  const expired = isClaimExpired(claim);
  const walletReady = wallet.status === 'ready' && Boolean(wallet.smartAccount);
  const mismatch = Boolean(
    wallet.email && emailLooksMismatched(wallet.email, claim.redactedAlias),
  );

  if (stage === 'receipt' || claim.status === 'claimed') {
    const hash = settlementTxHash ?? claim.settlementTxHash;
    return (
      <AppScreen>
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => router.replace('/')} />}
          title="Payment received"
        />
        <ReceiptSurface
          amount={amount}
          status="Claimed"
          title="USDC received"
          rows={[
            ['To', qaState ? '@tuan' : wallet.sessionUser?.username ? `@${wallet.sessionUser.username}` : 'Your wallet'],
            ['Network', 'Arc Testnet'],
            ['Status', 'Claimed'],
          ]}
        >
          <Button label="Go to Home" onPress={() => router.replace('/')} variant="secondary" />
          {hash ? <Button label="View on Arcscan" onPress={() => Linking.openURL(ARCSCAN_TX_URL(hash))} variant="ghost" /> : null}
        </ReceiptSurface>
      </AppScreen>
    );
  }

  if (stage === 'terminal' || expired || claim.status === 'refunded') {
    const refunded = claim.status === 'refunded';
    return (
      <AppScreen>
        <AppHeader
          leading={<IconButton icon="back" label="Close" onPress={() => router.replace('/')} />}
          title="Payment status"
        />
        <View style={styles.hero}>
          <AppText variant="overline">{refunded ? 'Payment refunded' : 'Payment expired'}</AppText>
          <AppText variant="display">
            {refunded ? 'Payment returned' : 'This invitation has expired'}
          </AppText>
          <AppText tone="secondary">
            {refunded
              ? `This invitation expired, so ${amount} was returned to the sender.`
              : 'The payment can no longer be received. The sender can recover it from Activity.'}
          </AppText>
        </View>
        <GlassCard elevated style={styles.resolutionCard}>
          <View style={styles.successIconSmall}><IconGlyph name="check" size={22} /></View>
          <AppText style={styles.expiredLabel} tone="danger" variant="overline">Expired</AppText>
          <AppText adjustsFontSizeToFit numberOfLines={1} variant="amount">{amount}</AppText>
          <AppText tone="secondary">This payment is no longer available to receive.</AppText>
          <View style={styles.centeredPill}><StatusPill label={refunded ? 'Refunded' : 'Expired'} tone={refunded ? 'success' : 'danger'} /></View>
        </GlassCard>
        <InfoPanel
          detail={refunded ? 'The payment has already been returned to the sender.' : 'Only the recorded sender can recover the funds.'}
          icon="shield"
          title={refunded ? 'No action needed' : 'Waiting for the sender'}
        />
        <View style={styles.flex} />
        <Button label="Go to Home" onPress={() => router.replace('/')} />
      </AppScreen>
    );
  }

  if (stage === 'invitation') {
    return (
      <AppScreen>
        <AppHeader
          leading={<IconButton icon="back" label="Close invitation" onPress={() => router.replace('/')} />}
          title="Claim payment"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Payment invitation</AppText>
          <AppText variant="display">{`You have ${amount} waiting`}</AppText>
          <AppText tone="secondary">
            Sign in and we’ll set up your wallet to receive it.
          </AppText>
        </View>
        <FadeSlideIn>
          <GlassCard elevated style={styles.invitationAmount}>
            <AppText variant="overline">For you</AppText>
            <AppText adjustsFontSizeToFit numberOfLines={1} variant="amount">{amount}</AppText>
          </GlassCard>
        </FadeSlideIn>
        <ClaimRecipient label={claim.redactedAlias} detail="Sent to this account" verified />
        <InfoPanel
          detail="The sender can refund it after it expires."
          icon="clock"
          title={qaState ? 'Expires in 3 days' : expiry.relative}
        />
        {claim.status === 'awaiting_deposit' ? (
          <InlineAlert message="The sender is still securing this payment. Check again shortly." tone="info" />
        ) : !claimToken ? (
          <InlineAlert message="Open the complete link from your invitation email to continue." tone="danger" />
        ) : null}
        <View style={styles.flex} />
        <Button
          disabled={claim.status !== 'pending' || !claimToken}
          label={wallet.isAuthenticated ? 'Continue to receive' : 'Sign in to receive'}
          onPress={() => setStage('identity')}
        />
      </AppScreen>
    );
  }

  if (!wallet.isAuthenticated && !qaState) {
    return (
      <KeyboardScreen>
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => setStage('invitation')} />}
          title="Sign in to receive"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Identity check</AppText>
          <AppText variant="display">Use the invited email</AppText>
          <AppText tone="secondary">Your sign-in keeps the payment tied to the intended recipient.</AppText>
        </View>
        {!otpSent ? (
          <TextField
            autoCapitalize="none"
            autoCorrect={false}
            error={actionError ?? undefined}
            keyboardType="email-address"
            label="Email"
            onChangeText={setEmail}
            placeholder="you@example.com"
            value={email}
          />
        ) : (
          <TextField
            autoComplete="one-time-code"
            error={actionError ?? undefined}
            helper="Enter the 6-digit code from your email."
            keyboardType="number-pad"
            label="Verification code"
            maxLength={6}
            onChangeText={setOtp}
            placeholder="000000"
            value={otp}
          />
        )}
        {googleError ? <InlineAlert message={googleError} title="Google sign-in unavailable" tone="warning" /> : null}
        <View style={styles.flex} />
        {!otpSent ? (
          <>
            <Button disabled={!email.trim() || googleBusy} label="Send verification code" loading={loadingAction} onPress={sendOtp} />
            <Button
              disabled={loadingAction}
              label="Continue with Google"
              loading={googleBusy}
              onPress={() => void signInWithGoogle()}
              variant="secondary"
            />
          </>
        ) : (
          <>
            <Button disabled={otp.trim().length !== 6} label="Verify and continue" loading={loadingAction} onPress={verifyOtp} />
            <Button
              label="Resend code"
              loading={loadingAction}
              onPress={() => void resendOtp()}
              variant="ghost"
            />
          </>
        )}
      </KeyboardScreen>
    );
  }

  if (stage === 'preparing' || (!walletReady && !qaState)) {
    return (
      <AppScreen>
        <AppHeader leading={<IconButton icon="back" label="Back" onPress={() => setStage('identity')} />} title="Receiving payment" />
        <View style={styles.hero}>
          <AppText variant="overline">Receiving</AppText>
          <AppText variant="display">
            {stage === 'preparing' ? `Receiving ${amount}` : 'Preparing your wallet'}
          </AppText>
          <AppText tone="secondary">
            {stage === 'preparing'
              ? 'Preparing your wallet and confirming your payment.'
              : wallet.status === 'error'
                ? 'Your wallet could not be restored safely. Return Home and try again.'
                : 'Restoring your secure VeyaPay wallet…'}
          </AppText>
        </View>
        {stage === 'preparing' ? (
          <FadeSlideIn>
            <GlassCard elevated style={styles.progressCard}>
              <ProgressRow detail="Setting up or restoring your wallet" icon="check" title="Setting up your wallet" tone="info" />
              <ProgressRow detail="Making sure this payment is for you" icon="clock" title="Checking your account" tone="info" />
              <ProgressRow detail="Confirming on Arc" icon="clock" title="Receiving" />
            </GlassCard>
          </FadeSlideIn>
        ) : null}
        <InfoPanel detail="Reopening this link won’t duplicate the payment." icon="refresh" title="You can reopen this link" />
        <View style={styles.flex} />
        <Button label="Check status" onPress={() => qaState ? undefined : id && loadClaim(id)} variant="secondary" />
        {actionError ? <InlineAlert message={actionError} tone="danger" /> : null}
      </AppScreen>
    );
  }

  if (qaState === 'claim-mismatch' || mismatch) {
    return (
      <AppScreen>
        <AppHeader title="Wrong account" />
        <View style={styles.hero}>
          <AppText variant="overline">Account check</AppText>
          <AppText variant="display">This invitation belongs to another account</AppText>
          <AppText tone="secondary">Sign in with the invited account to continue.</AppText>
        </View>
        <View accessibilityRole="alert" style={styles.mismatchAlert}>
          <IconGlyph name="alert" size={20} color={colors.textPrimary} />
          <View style={styles.mismatchAlertCopy}>
            <AppText variant="caption">You’re signed in with a different account</AppText>
            <AppText tone="secondary" variant="supporting">This payment was sent to {claim.redactedAlias}.</AppText>
          </View>
        </View>
        <ClaimRecipient label={claim.redactedAlias} detail="Invited account" verified />
        <ClaimRecipient label={qaState ? 't•••@example.com' : wallet.email ? redactEmail(wallet.email) : 'Current account'} detail="Currently signed in" />
        <View style={styles.mismatchSpacer} />
        <Button label="Switch account" onPress={() => void wallet.logout()} />
        <Button label="Cancel" onPress={() => router.replace('/')} variant="ghost" />
      </AppScreen>
    );
  }

  return (
    <AppScreen>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => setStage('invitation')} />}
        title="Claim payment"
      />
      <View style={styles.hero}>
        <AppText variant="overline">Ready to receive</AppText>
        <AppText variant="display">Confirm your payment</AppText>
        <AppText tone="secondary">The funds will settle into your VeyaPay wallet.</AppText>
      </View>
      <GlassCard elevated>
        <AppText adjustsFontSizeToFit numberOfLines={1} variant="balance">{amount}</AppText>
        <DetailRow label="Recipient" value={claim.redactedAlias} />
        <DetailRow label="Destination" value={wallet.mscaAddress ? shortHash(wallet.mscaAddress) : 'Your wallet'} mono />
        <DetailRow label="Network" value="Arc Testnet" />
      </GlassCard>
      {actionError ? <InlineAlert message={actionError} tone="danger" /> : null}
      <View style={styles.flex} />
      <Button label={`Receive ${amount}`} loading={loadingAction} onPress={claimPayment} />
    </AppScreen>
  );
}

function redactEmail(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.detailRow}>
      <AppText tone="secondary" variant="micro">{label}</AppText>
      <AppText numberOfLines={2} style={[styles.detailValue, mono && monoText]} variant="micro">{value}</AppText>
    </View>
  );
}

function ClaimRecipient({ label, detail, verified = false }: { label: string; detail: string; verified?: boolean }) {
  return (
    <GlassCard style={styles.recipient}>
      <View style={styles.recipientIcon}><IconGlyph name="mail" size={20} /></View>
      <View style={styles.recipientCopy}>
        <AppText style={styles.recipientLabel} variant="caption">{label}</AppText>
        <AppText tone="secondary" variant="micro">{detail}</AppText>
      </View>
      {verified ? <IconGlyph name="check" size={20} /> : null}
    </GlassCard>
  );
}

function InfoPanel({ title, detail, icon }: { title: string; detail: string; icon: 'clock' | 'refresh' | 'shield' }) {
  return (
    <GlassCard elevated style={styles.infoPanel}>
      <View style={styles.infoIcon}><IconGlyph name={icon} size={22} /></View>
      <View style={styles.infoCopy}>
        <AppText variant="body">{title}</AppText>
        <AppText tone="secondary" variant="caption">{detail}</AppText>
      </View>
    </GlassCard>
  );
}

function ProgressRow({ title, detail, icon, tone = 'neutral' }: { title: string; detail: string; icon: 'check' | 'clock'; tone?: 'info' | 'neutral' }) {
  // A clock on an info row is the in-flight step: it gets the 1.2s pulse.
  const inFlight = tone === 'info' && icon === 'clock';
  return (
    <View style={styles.progressRow}>
      <ProcessingPulse active={inFlight}>
        <View style={[styles.progressIcon, tone === 'info' && styles.progressIconActive]}><IconGlyph name={icon} size={16} /></View>
      </ProcessingPulse>
      <View style={styles.progressCopy}>
        <AppText style={styles.progressTitle} variant="caption">{title}</AppText>
        <AppText tone="secondary" variant="micro">{detail}</AppText>
      </View>
    </View>
  );
}

function ReceiptSurface({ title, amount, status, rows, children }: { title: string; amount: string; status: string; rows: Array<[string, string]>; children: ReactNode }) {
  return (
    <FadeSlideIn duration={motion.emphasis}>
    <GlassCard style={styles.receiptSurface}>
      <SuccessEmphasis>
        <View style={styles.receiptIcon}><IconGlyph name="check" size={32} /></View>
      </SuccessEmphasis>
      <AppText style={styles.receiptTitle} variant="section">{title}</AppText>
      <AppText adjustsFontSizeToFit numberOfLines={1} style={styles.receiptAmount} variant="balance">{amount}</AppText>
      <View style={styles.receiptPill}><StatusPill label={status} tone="success" /></View>
      <View style={styles.receiptSummary}>
        {rows.map(([label, value]) => <DetailRow key={label} label={label} value={value} />)}
      </View>
      <View style={styles.receiptActions}>{children}</View>
    </GlassCard>
    </FadeSlideIn>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minHeight: spacing[16] },
  hero: { gap: spacing[12] },
  recipient: { minHeight: 76, paddingHorizontal: spacing[16], paddingVertical: spacing[12], flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  recipientIcon: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  recipientCopy: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', gap: 3 },
  recipientLabel: { fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 14 },
  mismatchAlert: { width: '100%', height: 92, padding: spacing[16], borderRadius: radius.card, flexDirection: 'row', alignItems: 'center', gap: spacing[12], backgroundColor: colors.dangerTint },
  mismatchAlertCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  mismatchSpacer: { height: 112 },
  invitationAmount: { minHeight: 112, padding: spacing[20], gap: spacing[8], backgroundColor: colors.actionSoft },
  infoPanel: { minHeight: 76, padding: spacing[16], flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  infoIcon: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.neutralTint, alignItems: 'center', justifyContent: 'center' },
  infoCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  resolutionCard: { height: 292, padding: spacing[20], gap: spacing[12] },
  successIconSmall: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.successTint, alignItems: 'center', justifyContent: 'center' },
  expiredLabel: { marginTop: spacing[4] },
  centeredPill: { alignItems: 'center', marginTop: 'auto' },
  progressCard: { height: 212, padding: spacing[16], gap: 0 },
  progressRow: { height: 58, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  progressIcon: { width: 44, height: 44, borderRadius: radius.control, backgroundColor: colors.neutralTint, alignItems: 'center', justifyContent: 'center' },
  progressIconActive: { backgroundColor: colors.infoTint },
  progressCopy: { flex: 1, minWidth: 0, gap: 2 },
  progressTitle: { fontFamily: 'PlusJakartaSans-SemiBold' },
  receiptSurface: { minHeight: 552, paddingHorizontal: 0, paddingTop: spacing[32], paddingBottom: spacing[16], gap: spacing[16], alignItems: 'center', overflow: 'hidden', backgroundColor: colors.surfaceCardStrong, ...elevation.hero },
  receiptIcon: { width: 72, height: 72, borderRadius: radius.pill, backgroundColor: colors.successTint, alignItems: 'center', justifyContent: 'center' },
  receiptTitle: { fontSize: 24, lineHeight: 30, textAlign: 'center' },
  receiptAmount: { fontSize: 38, lineHeight: 46, textAlign: 'center' },
  receiptPill: { width: '100%', alignItems: 'center' },
  receiptSummary: { minHeight: 118, width: '100%', padding: spacing[16], gap: 10, backgroundColor: colors.surfaceSunken },
  receiptActions: { width: '100%', gap: spacing[16] },
  detailRow: {
    minHeight: 22,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing[16],
  },
  detailValue: { flex: 1, textAlign: 'right', fontFamily: 'PlusJakartaSans-SemiBold' },
});
