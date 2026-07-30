import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import type { Hex } from 'viem';

import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  FadeSlideIn,
  GlassCard,
  IconGlyph,
  IconButton,
  InfoCard,
  InlineAlert,
  KeyboardScreen,
  RecipientChip,
  StatusPill,
  SuccessEmphasis,
  TextField,
  Timeline,
} from '../../components/design';
import { ARCSCAN_TX_URL } from '../../circle';
import { useWallet } from '../../context/WalletProvider';
import {
  ESCROW_ADDRESS,
  USDC_ADDRESS,
  VERIFIER_ADDRESS,
  classifyAlias,
  depositClaim,
  isResolutionExpired,
  notifyClaim,
  parseUsdcToAtomic,
  prepareClaim,
  recordTransfer,
  resolveAlias,
  transferDirect,
  type PreparedClaim,
  type ResolvedRecipient,
} from '../../lib/send';
import { colors, layout, monoText, motion, spacing, tabBarStyles, typography } from '../../theme';

type FlowStep = 'recipient' | 'amount' | 'review' | 'processing' | 'receipt';
type AliasKind = 'username' | 'email';

function redactEmail(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}•••@${domain}`;
}

function formatAmount(value: string) {
  const [whole, fraction] = value.trim().split('.');
  return `${whole || '0'}${fraction ? `.${fraction}` : ''} USDC`;
}

function formatUsdcAtomic(amount: bigint): string {
  const whole = amount / BigInt(1_000_000);
  const fraction = (amount % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole.toString()}.${fraction}`;
}

function shortAddress(value: string) {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

function wasSigningCancelled(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /reject|cancel|denied|declined|4001/i.test(message);
}

function networkFeeLabel(qaState: string | undefined) {
  if (qaState === 'send-fee-sponsored') return '0.0 USDC';
  if (qaState === 'send-fee-charged') return '0.01 USDC';
  return 'Calculated at submission';
}

function StepHeader({
  step,
  onBack,
  title = 'Send',
}: {
  step: FlowStep;
  onBack?: () => void;
  title?: string;
}) {
  if (step === 'receipt') return null;
  return (
    <AppHeader
      leading={onBack ? <IconButton icon="back" label="Go back" onPress={onBack} /> : undefined}
      title={title}
    />
  );
}

export default function SendScreen() {
  const wallet = useWallet();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{
    to?: string | string[];
    amount?: string | string[];
    note?: string | string[];
    qaState?: string;
  }>();
  const qaState = __DEV__ ? params.qaState : undefined;
  const submitLock = useRef(false);
  const [step, setStep] = useState<FlowStep>('recipient');
  const [aliasInput, setAliasInput] = useState('');
  const [kind, setKind] = useState<AliasKind>('username');
  const [resolution, setResolution] = useState<ResolvedRecipient | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [amountAtomic, setAmountAtomic] = useState('');
  const [prepared, setPrepared] = useState<PreparedClaim | null>(null);
  const [txHash, setTxHash] = useState<Hex | null>(null);
  const [recorded, setRecorded] = useState(false);
  const [notified, setNotified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialError, setPartialError] = useState<string | null>(null);
  const [showTechnical, setShowTechnical] = useState(false);
  const [signingCancelled, setSigningCancelled] = useState(false);
  const rawRequestedNote = Array.isArray(params.note) ? params.note[0] : params.note;
  const requestedNote = rawRequestedNote?.slice(0, 80);

  useEffect(() => {
    if (!qaState?.startsWith('send-')) return;
    const direct = !qaState.includes('email') && qaState !== 'send-signing-rejected' && qaState !== 'send-processing';
    setAliasInput(direct ? '@alice' : 'alice@example.com');
    setKind(direct ? 'username' : 'email');
    setAmountInput(direct ? '5.00' : '25.00');
    setAmountAtomic(direct ? '5000000' : '25000000');
    setResolution(direct ? {
      username: 'alice',
      displayAlias: '@alice',
      displayName: 'Alice Nguyen',
      recipient: '0xb4223f9777f94bcc0d16ac56b0933ff4508835eb',
      expiresAt: Math.floor(Date.now() / 1000) + 300,
    } : null);
    setPrepared(direct ? null : {
      id: 'qa-claim',
      claimId: `0x${'1'.repeat(64)}`,
      escrowAddress: '0xb4223f9777f94bcc0d16ac56b0933ff4508835eb',
      usdcAddress: '0xb4223f9777f94bcc0d16ac56b0933ff4508835eb',
      amountAtomic: '25000000',
      expiresAtUnix: Math.floor(Date.now() / 1000) + 259200,
    });
    setTxHash(`0x${'2'.repeat(64)}`);
    setRecorded(true);
    setNotified(true);
    setSigningCancelled(qaState === 'send-signing-rejected');
    if (qaState === 'send-recipient') setStep('recipient');
    if (qaState === 'send-amount') setStep('amount');
    if (qaState === 'send-direct-review' || qaState === 'send-email-review' || qaState === 'send-signing-rejected' || qaState === 'send-fee-sponsored' || qaState === 'send-fee-charged') setStep('review');
    if (qaState === 'send-processing') setStep('processing');
    if (qaState === 'send-direct-receipt' || qaState === 'send-email-receipt') setStep('receipt');
  }, [qaState]);

  useEffect(() => {
    const tabVisible = step === 'recipient' || step === 'amount';
    navigation.setOptions({
      tabBarStyle: tabVisible ? tabBarStyles.visible : tabBarStyles.hidden,
    });
    return () => navigation.setOptions({ tabBarStyle: undefined });
  }, [navigation, step]);

  useEffect(() => {
    const to = Array.isArray(params.to) ? params.to[0] : params.to;
    if (to && step === 'recipient' && !aliasInput) {
      setAliasInput(to);
    }
    const requestedAmount = Array.isArray(params.amount) ? params.amount[0] : params.amount;
    if (
      requestedAmount &&
      !amountInput &&
      /^\d{1,9}(?:\.\d{1,6})?$/.test(requestedAmount) &&
      Number(requestedAmount) > 0
    ) {
      setAmountInput(requestedAmount);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.amount, params.to]);

  const walletReady = wallet.status === 'ready' && Boolean(wallet.smartAccount);
  const sessionReady = wallet.sessionStatus === 'ready';
  const missingEnv =
    USDC_ADDRESS.length === 0 ||
    ESCROW_ADDRESS.length === 0 ||
    VERIFIER_ADDRESS.length === 0;

  function resetFlow() {
    setStep('recipient');
    setAliasInput('');
    setKind('username');
    setResolution(null);
    setAmountInput('');
    setAmountAtomic('');
    setPrepared(null);
    setTxHash(null);
    setRecorded(false);
    setNotified(false);
    setError(null);
    setPartialError(null);
    setSigningCancelled(false);
    submitLock.current = false;
  }

  async function continueRecipient() {
    if (submitLock.current) return;
    const trimmed = aliasInput.trim();
    if (!trimmed) {
      setError('Enter a @username or email address.');
      return;
    }
    setError(null);
    const nextKind = classifyAlias(trimmed);
    setKind(nextKind);
    if (nextKind === 'username' && resolution && !isResolutionExpired(resolution)) {
      setStep('amount');
      return;
    }
    if (nextKind === 'email') {
      setResolution(null);
      setStep('amount');
      return;
    }

    submitLock.current = true;
    setLoading(true);
    try {
      const resolved = await resolveAlias(trimmed);
      setResolution(resolved);
    } catch (err) {
      setError('We could not verify that recipient. Check the username and try again.');
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  }

  async function continueAmount() {
    if (submitLock.current) return;
    setError(null);
    let atomic: string;
    try {
      atomic = parseUsdcToAtomic(amountInput);
    } catch (err) {
      setError('Enter a valid amount greater than 0 with no more than 6 decimal places.');
      return;
    }
    setAmountAtomic(atomic);

    if (kind === 'username') {
      setStep('review');
      return;
    }

    submitLock.current = true;
    setLoading(true);
    try {
      const nextPrepared = await prepareClaim(aliasInput.trim(), atomic);
      setPrepared(nextPrepared);
      setStep('review');
    } catch (err) {
      setError('We could not prepare this email payment. No funds moved. Try again.');
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  }

  async function retryRecord(hash: Hex) {
    if (!resolution || submitLock.current) return;
    submitLock.current = true;
    setLoading(true);
    setPartialError(null);
    setSigningCancelled(false);
    try {
      await recordTransfer({ txHash: hash, username: resolution.username });
      setRecorded(true);
    } catch (err) {
      setPartialError('Your transfer is confirmed, but Activity has not synced yet. Try syncing again.');
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  }

  async function retryNotify(hash: Hex) {
    if (!prepared || submitLock.current) return;
    submitLock.current = true;
    setLoading(true);
    setPartialError(null);
    try {
      await notifyClaim({ claimId: prepared.id, depositTxHash: hash });
      setNotified(true);
    } catch (err) {
      setPartialError('Funds are secured, but the invitation is still pending. Try sending it again.');
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  }

  async function confirmSend() {
    if (!wallet.smartAccount || submitLock.current) return;
    if (kind === 'username' && (!resolution || isResolutionExpired(resolution))) {
      setError('Recipient verification expired. Verify the recipient again before sending.');
      setStep('recipient');
      setResolution(null);
      return;
    }
    if (kind === 'email' && !prepared) {
      setError('This payment is no longer prepared. Review the amount again.');
      setStep('amount');
      return;
    }

    submitLock.current = true;
    setLoading(true);
    setError(null);
    setPartialError(null);
    setSigningCancelled(false);
    setStep('processing');
    try {
      if (kind === 'username' && resolution) {
        const result = await transferDirect({
          account: wallet.smartAccount,
          recipient: resolution.recipient,
          amountAtomic,
        });
        setTxHash(result.txHash);
        try {
          await recordTransfer({ txHash: result.txHash, username: resolution.username });
          setRecorded(true);
        } catch (recordError) {
          setPartialError('Your transfer is confirmed, but Activity has not synced yet. Try syncing again.');
        }
      } else if (prepared) {
        const result = await depositClaim({ account: wallet.smartAccount, prepared });
        setTxHash(result.txHash);
        try {
          await notifyClaim({ claimId: prepared.id, depositTxHash: result.txHash });
          setNotified(true);
        } catch (notifyError) {
          setPartialError('Funds are secured, but the invitation is still pending. Try sending it again.');
        }
      }
      setStep('receipt');
    } catch (err) {
      const cancelled = wasSigningCancelled(err);
      setSigningCancelled(cancelled);
      setError(cancelled ? null : kind === 'username'
        ? 'The transfer was not submitted. Review the payment and try again.'
        : 'The deposit was not confirmed. Review the payment and try again.');
      setStep('review');
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  }

  if ((!walletReady || !sessionReady) && !qaState) {
    return (
      <AppScreen contentStyle={styles.tabContent}>
        <AppHeader title="Send" />
        <View style={styles.hero}>
          <AppText variant="overline">Wallet preparation</AppText>
          <AppText variant="display">Almost ready to send</AppText>
          <AppText tone="secondary">
            {!wallet.isAuthenticated
              ? 'Sign in from Home to send USDC.'
              : !walletReady
                ? wallet.status === 'error'
                  ? 'Your wallet could not be prepared safely. Return Home and try again.'
                  : 'Preparing your wallet…'
                : wallet.sessionStatus === 'error'
                  ? 'Your secure VeyaPay session could not be restored.'
                  : 'Restoring your VeyaPay session…'}
          </AppText>
        </View>
        {walletReady && wallet.sessionStatus === 'error' ? (
          <Button label="Try session again" onPress={wallet.retrySessionExchange} />
        ) : null}
      </AppScreen>
    );
  }

  if (step === 'recipient') {
    return (
      <KeyboardScreen contentStyle={styles.tabKeyboardContent}>
        <StepHeader
          step={step}
          onBack={() => navigation.canGoBack() ? navigation.goBack() : navigation.navigate('index' as never)}
        />
        <View style={styles.hero}>
          <AppText variant="overline">Recipient</AppText>
          <AppText variant="display">Who are you sending to?</AppText>
          <AppText tone="secondary">
            {resolution
              ? 'Enter a @username. We’ll show who you’re sending to before you continue.'
              : 'Enter a @username or email. You will review the destination before sending.'}
          </AppText>
        </View>
        {missingEnv && !qaState ? (
          <InlineAlert message="This build is missing payment environment configuration." tone="danger" />
        ) : null}
        <TextField
          autoCapitalize="none"
          autoCorrect={false}
          error={error ?? undefined}
          helper={
            resolution
              ? 'Username found'
              : aliasInput.trim()
              ? classifyAlias(aliasInput) === 'email'
                ? 'Email payment · recoverable after expiry'
                : 'Direct username transfer'
              : 'Example: @alice or friend@example.com'
          }
          keyboardType="email-address"
          label={resolution ? 'Username' : 'Username or email'}
          onChangeText={(value) => {
            setAliasInput(value);
            setResolution(null);
          }}
          placeholder="@alice or email"
          value={aliasInput}
          visualFocused={Boolean(resolution)}
        />
        {resolution ? (
          <>
            <RecipientChip
              detail="Verified on VeyaPay"
              label={`${resolution.displayName} · ${resolution.displayAlias}`}
            />
            <GlassCard style={styles.verifiedInfo}>
              <View style={styles.verifiedIcon}><IconGlyph name="shield" size={22} /></View>
              <View style={styles.verifiedCopy}>
                <AppText variant="body">Wallet details</AppText>
                <AppText tone="secondary" variant="caption">You’ll see the exact wallet address before you send.</AppText>
              </View>
            </GlassCard>
          </>
        ) : (
          <InfoCard title="Private by design">
            <AppText tone="secondary" variant="caption">
              Private email addresses are never written to the public transaction.
            </AppText>
          </InfoCard>
        )}
        <View style={styles.flex} />
        <Button
          disabled={(missingEnv && !qaState) || aliasInput.trim().length === 0}
          label="Continue"
          loading={loading}
          onPress={continueRecipient}
          style={styles.recipientCta}
        />
      </KeyboardScreen>
    );
  }

  if (step === 'amount') {
    const recipientLabel =
      kind === 'username' && resolution
        ? resolution.displayAlias
        : redactEmail(aliasInput.trim());
    const availableAtomic = wallet.balanceAtomic;
    const availableLabel = availableAtomic === null ? '— USDC' : `${formatUsdcAtomic(availableAtomic)} USDC`;
    return (
      <KeyboardScreen contentStyle={styles.tabKeyboardContent}>
        <StepHeader step={step} onBack={() => setStep('recipient')} />
        <View style={styles.hero}>
          <AppText variant="overline">Amount</AppText>
          <AppText variant="display">How much?</AppText>
          <AppText tone="secondary">
            {`Enter how much USDC you want to send to ${recipientLabel}.`}
          </AppText>
        </View>
        <RecipientChip
          detail={kind === 'username' ? 'Verified recipient' : 'Email invitation'}
          icon={kind === 'username' ? 'user' : 'mail'}
          label={recipientLabel}
        />
        {requestedNote ? (
          <InfoCard title="Request note">
            <AppText tone="secondary" variant="caption">{requestedNote}</AppText>
          </InfoCard>
        ) : null}
        <View style={styles.amountGroup}>
          <AppText variant="caption">Amount</AppText>
          <View style={styles.amountField}>
            <View style={styles.amountInputRow}>
              <TextInput
                accessibilityLabel="Amount"
                keyboardType="decimal-pad"
                onChangeText={setAmountInput}
                placeholder="0.00"
                placeholderTextColor={colors.textTertiary}
                style={styles.amountInput}
                value={amountInput}
              />
              <AppText tone="secondary" variant="caption">USDC</AppText>
            </View>
          <AppText tone="secondary" variant="supporting">
              Available: {availableLabel}
            </AppText>
          </View>
          {error ? <InlineAlert message={error} tone="danger" /> : null}
          <View style={styles.quickAmounts}>
            {(['10', '25', '50', 'Max'] as const).map((quick) => {
              const maxDisabled = quick === 'Max' && (availableAtomic === null || availableAtomic <= BigInt(0));
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={quick === 'Max' ? 'Use full available balance' : `Use ${quick} USDC`}
                  accessibilityState={{ disabled: maxDisabled }}
                  disabled={maxDisabled}
                  key={quick}
                  onPress={() => setAmountInput(quick === 'Max' ? formatUsdcAtomic(availableAtomic!) : quick)}
                  style={({ pressed }) => [styles.quickAmount, pressed && styles.pressed]}
                >
                  <AppText tone={maxDisabled ? 'secondary' : 'primary'} variant="supporting">{quick}</AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View style={styles.flex} />
        <Button
          disabled={amountInput.trim().length === 0}
          label="Review transfer"
          loading={loading}
          onPress={continueAmount}
          style={styles.amountCta}
        />
      </KeyboardScreen>
    );
  }

  if (step === 'processing') {
    return (
      <AppScreen contentStyle={styles.flowContent}>
        <AppHeader leading={<IconButton disabled icon="back" label="Processing" onPress={() => undefined} />} title="Processing" />
        <View style={styles.hero}>
          <AppText variant="overline">On Arc Testnet</AppText>
          <AppText variant="display">{`Sending ${formatAmount(amountInput)}`}</AppText>
          <AppText tone="secondary">Your transfer was submitted. This can take a moment.</AppText>
        </View>
        <FadeSlideIn>
          <GlassCard style={styles.processingCard}>
            <Timeline
              items={[
                { title: 'Submitted', detail: 'Transaction submitted', tone: 'success' },
                { title: 'Confirming on Arc', detail: 'This may take a moment', tone: 'warning', active: true },
                { title: 'Recorded', detail: 'It’ll appear in Activity once confirmed.', tone: 'neutral' },
              ]}
            />
          </GlassCard>
        </FadeSlideIn>
        <FadeSlideIn delay={60}>
          <GlassCard style={styles.verifiedInfo}>
            <View style={styles.verifiedIcon}><IconGlyph name="shield" size={22} /></View>
            <View style={styles.verifiedCopy}>
              <AppText variant="body">You can leave this screen</AppText>
              <AppText tone="secondary" variant="caption">We’ll check this transfer when you return. It won’t be sent twice.</AppText>
            </View>
          </GlassCard>
        </FadeSlideIn>
        <View style={styles.flex} />
        <Button disabled label="Check status" onPress={() => undefined} variant="secondary" />
      </AppScreen>
    );
  }

  if (step === 'review') {
    const direct = kind === 'username';
    const cancelled = signingCancelled || qaState === 'send-signing-rejected';
    const recipient = direct && resolution ? `${resolution.displayName} · ${resolution.displayAlias}` : redactEmail(aliasInput.trim());
    const networkFee = networkFeeLabel(qaState);
    return (
      <AppScreen contentStyle={styles.tabContent}>
        <StepHeader step={step} onBack={() => setStep('amount')} title={direct ? 'Send' : 'Review payment'} />
        <View style={styles.hero}>
          <AppText variant="overline">{cancelled ? 'Signing cancelled' : 'Before you send'}</AppText>
          <AppText variant="display">{cancelled ? 'Nothing was sent' : direct ? 'Review transfer' : 'Review email payment'}</AppText>
          <AppText tone="secondary">
            {cancelled
              ? 'You cancelled before confirming. Your payment details are still here.'
              : direct
              ? 'Check the amount, recipient, and wallet address before you send.'
              : 'They’ll sign in to receive. If it expires, you can refund it.'}
          </AppText>
        </View>
        <GlassCard style={styles.amountSummary}>
          <AppText variant="overline">{direct ? 'You send' : 'Amount'}</AppText>
          <AppText adjustsFontSizeToFit numberOfLines={1} variant="balance">
            {formatAmount(amountInput)}
          </AppText>
        </GlassCard>
        <RecipientChip
          detail={direct ? 'Wallet address verified' : 'Recipient'}
          icon={direct ? 'user' : 'mail'}
          label={recipient}
        />
        {requestedNote ? (
          <InfoCard title="Request note">
            <AppText tone="secondary" variant="caption">{requestedNote}</AppText>
          </InfoCard>
        ) : null}
        <GlassCard style={styles.reviewDetails}>
          <ReviewRow icon={direct ? 'send' : 'clock'} label={direct ? 'Type' : 'Expires'} value={direct ? 'Direct transfer' : 'In 3 days'} />
          <ReviewRow icon="wallet" label="Network" value="Arc Testnet" />
          <ReviewRow icon="wallet" label="Network fee" value={networkFee} />
        </GlassCard>
        {!cancelled ? <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showTechnical }}
          onPress={() => setShowTechnical((current) => !current)}
          style={({ pressed }) => [styles.technicalDetails, pressed && styles.pressed]}
        >
          <AppText variant="caption">Technical details</AppText>
          {showTechnical ? <AppText tone="secondary" variant="caption">Hide</AppText> : <IconGlyph name="chevron" size={18} />}
        </Pressable> : null}
        {showTechnical && (
          <GlassCard>
            {direct && resolution ? <ReviewRow label="Destination" mono value={resolution.recipient} /> : null}
            {!direct && prepared ? <ReviewRow label="Claim reference" mono value={shortAddress(prepared.claimId)} /> : null}
          </GlassCard>
        )}
        {error ? <InlineAlert message={error} tone="danger" /> : null}
        <View style={styles.flex} />
        <Button label={`Send ${Number(amountInput)} USDC`} loading={loading} onPress={confirmSend} style={[styles.reviewCta, cancelled && styles.rejectedCta]} />
        {cancelled ? <Button label="Edit details" onPress={() => { setSigningCancelled(false); setStep('amount'); }} variant="ghost" /> : null}
      </AppScreen>
    );
  }

  const direct = kind === 'username';
  return (
    <AppScreen contentStyle={styles.tabContent}>
      <AppHeader
        leading={<IconButton icon="back" label="Back to Send" onPress={resetFlow} />}
        title={direct ? 'Receipt' : 'Payment sent'}
      />
      <FadeSlideIn duration={motion.emphasis}>
      <GlassCard style={styles.receiptSurface}>
        <SuccessEmphasis>
          <View style={[styles.receiptIcon, !direct && styles.receiptIconInfo]}><IconGlyph name="check" size={28} /></View>
        </SuccessEmphasis>
        <AppText variant="section">{direct ? 'USDC sent' : 'USDC is ready'}</AppText>
        <AppText adjustsFontSizeToFit numberOfLines={1} style={styles.receiptAmount} variant="balance">{formatAmount(amountInput)}</AppText>
        <StatusPill iconName={direct ? 'check' : 'clock'} label={direct ? 'Received' : 'Waiting for recipient'} tone={direct ? 'success' : 'info'} />
        <View style={styles.receiptDetails}>
          <ReviewRow compact label="To" value={direct ? (resolution?.displayAlias ?? '@alice') : redactEmail(aliasInput.trim())} />
          {!direct ? <ReviewRow compact label="Expires" value="In 3 days" /> : <ReviewRow compact label="Network" value="Arc Testnet" />}
          <ReviewRow compact label="Status" value={direct ? 'Received' : 'Waiting'} />
        </View>
        <Button label={direct ? 'View on Arcscan' : 'View payment'} onPress={() => txHash && Linking.openURL(ARCSCAN_TX_URL(txHash))} style={styles.receiptAction} variant="secondary" />
        <Button label={direct ? 'Done' : 'Resend invitation'} onPress={direct ? resetFlow : () => txHash && retryNotify(txHash)} style={styles.receiptAction} variant="ghost" />
      </GlassCard>
      </FadeSlideIn>
      {partialError ? <InlineAlert message={partialError} tone="warning" /> : null}
      {direct && txHash && !recorded ? (
        <Button label="Sync Activity" loading={loading} onPress={() => retryRecord(txHash)} />
      ) : null}
      {!direct && txHash && !notified ? (
        <Button label="Resend invitation" loading={loading} onPress={() => retryNotify(txHash)} />
      ) : null}
    </AppScreen>
  );
}

function ReviewRow({ label, value, mono = false, icon, compact = false }: { label: string; value: string; mono?: boolean; icon?: 'send' | 'wallet' | 'clock'; compact?: boolean }) {
  return (
    <View style={[styles.reviewRow, compact && styles.reviewRowCompact]}>
      {icon ? <View style={styles.reviewIcon}><IconGlyph name={icon} size={22} /></View> : null}
      <AppText tone="secondary" variant="supporting">
        {label}
      </AppText>
      <AppText numberOfLines={2} style={[styles.reviewValue, mono && monoText]} variant="supporting">
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  flowContent: { paddingBottom: spacing[20] },
  tabContent: { paddingBottom: layout.tabBarContentInset },
  tabKeyboardContent: { flex: 1, paddingBottom: layout.tabBarContentInset },
  flex: { flex: 1, minHeight: spacing[16] },
  hero: { gap: spacing[12] },
  reviewRow: {
    minHeight: 44,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing[12],
  },
  reviewValue: { flex: 1, textAlign: 'right' },
  reviewRowCompact: { minHeight: 28, alignItems: 'center' },
  reviewIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  reviewDetails: { minHeight: 180, gap: spacing[8] },
  receiptHero: { alignItems: 'center', gap: spacing[12], paddingVertical: spacing[16] },
  successMark: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  amountGroup: { width: '100%', gap: spacing[8] },
  amountCta: { marginTop: 108 },
  recipientCta: { marginTop: 48 },
  amountField: {
    height: 90,
    width: '100%',
    paddingHorizontal: spacing[16],
    paddingVertical: spacing[8],
    borderWidth: 2,
    borderColor: colors.actionPrimary,
    borderRadius: 12,
    backgroundColor: colors.surfaceCard,
    gap: spacing[4],
  },
  amountInput: { ...typography.amount, flex: 1, minHeight: 44, color: colors.textPrimary, padding: 0 },
  amountInputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[8], minHeight: 44 },
  quickAmounts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[8] },
  quickAmount: {
    minHeight: 36,
    minWidth: 60,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surfaceCard,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.76 },
  amountSummary: { height: 112, backgroundColor: colors.actionSoft },
  reviewCta: { marginTop: 20 },
  rejectedCta: { marginTop: 36 },
  receiptSurface: { height: 552, alignItems: 'center', paddingTop: spacing[32], paddingBottom: spacing[16], gap: spacing[16], overflow: 'hidden' },
  receiptIcon: { width: 72, height: 72, borderRadius: 999, backgroundColor: '#E4F4EC', alignItems: 'center', justifyContent: 'center' },
  receiptIconInfo: { backgroundColor: '#E6ECFA' },
  receiptAmount: { marginTop: spacing[8] },
  receiptDetails: { alignSelf: 'stretch', height: 118, marginHorizontal: -spacing[16], padding: spacing[16], gap: 0, backgroundColor: colors.surfaceCard },
  receiptAction: { alignSelf: 'stretch', marginHorizontal: -spacing[16] },
  processingCard: { height: 212 },
  technicalDetails: {
    minHeight: 68,
    padding: spacing[16],
    borderRadius: 16,
    backgroundColor: colors.surfaceCard,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  verifiedInfo: { minHeight: 94, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  verifiedIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  verifiedCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
});
