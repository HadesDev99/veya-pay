import { useMemo, useState } from 'react';
import { Clipboard, Pressable, Share, StyleSheet, TextInput, View } from 'react-native';
import * as ExpoLinking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';

import { useWallet } from '../context/WalletProvider';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InfoCard,
  InlineAlert,
  KeyboardScreen,
  TextField,
  Timeline,
} from '../components/design';
import { colors, elevation, radius, spacing, typography } from '../theme';

type RequestStep = 'hub' | 'details' | 'ready' | 'offline';

function publicLink(path: string, queryParams: Record<string, string>): string {
  const apiOrigin = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (apiOrigin?.startsWith('https://')) {
    const url = new URL(path, `${apiOrigin}/`);
    Object.entries(queryParams).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
    return url.toString();
  }
  return ExpoLinking.createURL(path.replace(/^\/+/, ''), {
    scheme: 'veyapay',
    queryParams,
  });
}

function profileLink(username: string): string {
  return publicLink('/send', { to: `@${username}` });
}

function requestLink(username: string, amount: string, note: string): string {
  return publicLink('/send', {
    to: `@${username}`,
    amount,
    ...(note ? { note } : {}),
  });
}

function parseRequestAmount(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d{1,9}(?:\.\d{1,6})?$/.test(trimmed)) return null;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return trimmed;
}

function notePrivacyError(value: string): string | null {
  const note = value.trim();
  if (!note) return null;
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/i.test(note)) {
    return 'Do not include an email address in a public request note.';
  }
  if (/0x[a-f0-9]{40}/i.test(note)) {
    return 'Do not include a wallet address in a public request note.';
  }
  if (/\b(?:otp|password|passcode|auth token|claim token)\b/i.test(note)) {
    return 'Do not include a secret or access code in a public request note.';
  }
  return null;
}

function initialPreview(
  qaState: string | undefined,
): { step: RequestStep; amount: string; note: string } {
  if (!__DEV__) return { step: 'hub', amount: '', note: '' };
  if (qaState === 'request-empty') return { step: 'details', amount: '', note: '' };
  if (qaState === 'request-ready') return { step: 'details', amount: '25.00', note: 'Dinner' };
  if (qaState === 'request-link') return { step: 'ready', amount: '25.00', note: 'Dinner' };
  if (qaState === 'request-offline') return { step: 'offline', amount: '25.00', note: 'Dinner' };
  return { step: 'hub', amount: '', note: '' };
}

export default function ReceiveScreen() {
  const router = useRouter();
  const wallet = useWallet();
  const { qaState } = useLocalSearchParams<{ qaState?: string }>();
  const preview = initialPreview(qaState);
  const username = __DEV__ && qaState ? 'tuan' : wallet.sessionUser?.username;
  const [step, setStep] = useState<RequestStep>(preview.step);
  const [amountInput, setAmountInput] = useState(preview.amount);
  const [noteInput, setNoteInput] = useState(preview.note);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const formattedAmount = parseRequestAmount(amountInput);
  const noteError = notePrivacyError(noteInput);
  const paymentLink = useMemo(
    () => username && formattedAmount && !noteError
      ? requestLink(username, formattedAmount, noteInput.trim())
      : null,
    [formattedAmount, noteError, noteInput, username],
  );

  async function shareProfile() {
    if (!username) return;
    const link = profileLink(username);
    await Share.share({ message: `Send me USDC on VeyaPay: @${username}\n${link}` });
  }

  function createRequest() {
    if (!formattedAmount) {
      setAmountError('Enter an amount greater than 0 with no more than 6 decimal places.');
      return;
    }
    if (noteError) return;
    setAmountError(null);
    setCopied(false);
    setStep('ready');
  }

  async function shareRequest() {
    if (!paymentLink) return;
    try {
      await Share.share({
        message: `Pay @${username} ${formattedAmount} USDC on VeyaPay${
          noteInput.trim() ? ` for ${noteInput.trim()}` : ''
        }\n${paymentLink}`,
      });
    } catch {
      setStep('offline');
    }
  }

  function copyRequestLink() {
    if (!paymentLink) return;
    Clipboard.setString(paymentLink);
    setCopied(true);
  }

  if (!username) {
    return (
      <AppScreen testID="receive-profile">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
          title="Receive USDC"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Receive</AppText>
          <AppText variant="display">Choose your public username</AppText>
          <AppText tone="secondary">
            Finish onboarding before sharing a profile or creating a payment request.
          </AppText>
        </View>
        <GlassCard style={styles.emptyIdentity}>
          <View style={styles.emptyIdentityIcon}><IconGlyph name="receive" size={34} /></View>
          <AppText variant="section">Username not set</AppText>
        </GlassCard>
        <View style={styles.flexSpacer} />
        <Button label="Choose username" onPress={() => router.push('/onboarding')} />
      </AppScreen>
    );
  }

  if (step === 'details') {
    return (
      <KeyboardScreen testID="request-payment-details">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => setStep('hub')} />}
          title="Request payment"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Request</AppText>
          <AppText variant="display">How much?</AppText>
          <AppText tone="secondary">Set an amount and optional note for your request.</AppText>
        </View>
        <View style={styles.amountGroup}>
          <AppText variant="caption">Amount</AppText>
          <View style={[styles.amountField, amountError && styles.amountFieldError]}>
            <View style={styles.amountRow}>
              <TextInput
                accessibilityLabel="Requested amount in USDC"
                keyboardType="decimal-pad"
                maxLength={16}
                onChangeText={(value) => {
                  setAmountInput(value);
                  setAmountError(null);
                  setCopied(false);
                }}
                placeholder="0.00"
                placeholderTextColor={colors.textTertiary}
                style={styles.amountInput}
                value={amountInput}
              />
              <AppText tone="secondary" variant="caption">USDC</AppText>
            </View>
            <AppText tone="secondary" variant="supporting">USDC on Arc Testnet</AppText>
          </View>
          <View style={styles.quickAmounts}>
            {['10', '25', '50'].map((quick) => (
              <Pressable
                accessibilityLabel={`Request ${quick} USDC`}
                accessibilityRole="button"
                key={quick}
                onPress={() => {
                  setAmountInput(`${quick}.00`);
                  setAmountError(null);
                  setCopied(false);
                }}
                style={({ pressed }) => [
                  styles.quickAmount,
                  amountInput === `${quick}.00` && styles.quickAmountSelected,
                  pressed && styles.pressed,
                ]}
              >
                <AppText variant="supporting">{quick}</AppText>
              </Pressable>
            ))}
          </View>
          {amountError ? (
            <AppText accessibilityLiveRegion="polite" tone="danger" variant="supporting">
              {amountError}
            </AppText>
          ) : null}
        </View>
        <View style={styles.detailsSpacer} />
        <TextField
          error={noteError ?? undefined}
          helper="Included in the request link"
          label="Note (optional)"
          maxLength={80}
          onChangeText={(value) => {
            setNoteInput(value);
            setCopied(false);
          }}
          placeholder="Add a note"
          value={noteInput}
          visualFocused
        />
        <Button
          disabled={!formattedAmount || Boolean(noteError)}
          label="Create request"
          onPress={createRequest}
        />
      </KeyboardScreen>
    );
  }

  if (step === 'offline') {
    return (
      <AppScreen testID="request-payment-offline">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => setStep('ready')} />}
          title="Request ready"
        />
        <InlineAlert
          iconName="wifi-off"
          message="You’re offline. Your request link is still available."
          tone="neutral"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Sharing paused</AppText>
          <AppText variant="display">Request saved</AppText>
          <AppText tone="secondary">Copy the link now or share when you’re back online.</AppText>
        </View>
        <GlassCard style={styles.timelineCard}>
          <Timeline
            items={[
              { title: 'Request saved', detail: `${formattedAmount} USDC${noteInput.trim() ? ` · ${noteInput.trim()}` : ''}`, tone: 'info', iconName: 'check' },
              { title: 'Waiting to reconnect', detail: 'No payment is created by sharing a request', tone: 'success' },
              { title: 'Share when online', detail: 'Reconnect to open the native share sheet', tone: 'warning', active: true, iconName: 'refresh' },
            ]}
          />
        </GlassCard>
        <InfoCard>
          <View style={styles.infoRow}>
            <View style={styles.infoIcon}><IconGlyph name="shield" size={22} /></View>
            <View style={styles.infoCopy}>
              <AppText>Your request link is unchanged</AppText>
              <AppText tone="secondary" variant="caption">Public link remains safe to copy.</AppText>
            </View>
          </View>
        </InfoCard>
        <View style={styles.flexSpacer} />
        <Button label="Check again" onPress={() => setStep('ready')} />
        <Button
          accessibilityHint="Copies the request link to your clipboard"
          label={copied ? 'Link copied' : 'Copy link'}
          onPress={copyRequestLink}
          variant="secondary"
        />
      </AppScreen>
    );
  }

  if (step === 'ready' && paymentLink && formattedAmount) {
    return (
      <AppScreen testID="request-payment-ready">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => setStep('details')} />}
          title="Request ready"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Payment request</AppText>
          <AppText variant="display">{`Request ${formattedAmount} USDC`}</AppText>
          <AppText tone="secondary">Share this request with another VeyaPay user.</AppText>
        </View>
        <GlassCard accessibilityLabel={`Payment request QR for ${formattedAmount} USDC`} style={styles.requestCard}>
          <View style={styles.requestQr}>
            <QRCode backgroundColor="transparent" color={colors.textPrimary} size={92} value={paymentLink} />
          </View>
          <AppText variant="section">{formattedAmount} USDC</AppText>
          <AppText tone="secondary" variant="caption">
            {noteInput.trim() ? `${noteInput.trim()} · ` : ''}Arc Testnet
          </AppText>
          <AppText tone="secondary" variant="caption">Public request link · no claim token</AppText>
        </GlassCard>
        <InlineAlert
          message="Anyone with the link can view the amount and note."
          title="Public request"
          tone="warning"
        />
        <View style={styles.flexSpacer} />
        <Button label="Share request" onPress={shareRequest} />
        <Button
          accessibilityHint="Copies the request link to your clipboard"
          label={copied ? 'Link copied' : 'Copy link'}
          onPress={copyRequestLink}
          variant="secondary"
        />
      </AppScreen>
    );
  }

  const publicProfileLink = profileLink(username);
  return (
    <AppScreen testID="receive-profile">
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title="Receive USDC"
      />
      <View style={styles.hero}>
        <AppText variant="overline">Receive</AppText>
        <AppText variant="display">Receive USDC</AppText>
        <AppText tone="secondary">Share your profile or request a specific amount.</AppText>
      </View>
      <GlassCard accessibilityLabel={`Public receive QR for @${username}`} style={styles.identityCard}>
        <View style={styles.qrFrame}>
          <QRCode backgroundColor="transparent" color={colors.textPrimary} size={92} value={publicProfileLink} />
        </View>
        <AppText variant="section">{`@${username}`}</AppText>
        <AppText tone="secondary" variant="caption">USDC on Arc Testnet</AppText>
        <AppText style={styles.centerText} tone="secondary" variant="caption">
          This QR only shares your public profile.
        </AppText>
      </GlassCard>
      <View style={styles.flexSpacer} />
      <Button label="Share profile" onPress={shareProfile} />
      <Button label="Request payment" onPress={() => setStep('details')} variant="secondary" />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: spacing[12] },
  centerText: { textAlign: 'center' },
  flexSpacer: { flex: 1, minHeight: spacing[16] },
  detailsSpacer: { flex: 1, minHeight: spacing[16] },
  identityCard: {
    minHeight: 268,
    padding: spacing[20],
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[12],
    ...elevation.card,
  },
  qrFrame: {
    width: 132,
    height: 132,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.card,
    backgroundColor: colors.actionSoft,
  },
  emptyIdentity: {
    minHeight: 268,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[16],
  },
  emptyIdentityIcon: {
    width: 84,
    height: 84,
    borderRadius: radius.card,
    backgroundColor: colors.actionSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountGroup: { width: '100%', gap: spacing[8] },
  amountField: {
    minHeight: 86,
    paddingHorizontal: spacing[16],
    paddingVertical: 14,
    borderWidth: 2,
    borderColor: colors.actionPrimary,
    borderRadius: radius.control,
    backgroundColor: colors.surfaceCard,
    gap: spacing[4],
    ...elevation.control,
  },
  amountFieldError: { borderColor: colors.dangerSolid },
  amountRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[8] },
  amountInput: {
    ...typography.amount,
    flex: 1,
    minHeight: 44,
    padding: 0,
    color: colors.textPrimary,
    fontSize: 32,
    lineHeight: 40,
  },
  quickAmounts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[8] },
  quickAmount: {
    minWidth: 60,
    minHeight: 36,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceCard,
  },
  quickAmountSelected: { backgroundColor: colors.actionSoft, borderColor: colors.borderStrong },
  pressed: { opacity: 0.76 },
  requestCard: {
    minHeight: 268,
    padding: spacing[20],
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[12],
    ...elevation.card,
  },
  requestQr: {
    width: 132,
    height: 132,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.card,
    backgroundColor: colors.actionSoft,
  },
  timelineCard: { minHeight: 212, paddingHorizontal: spacing[20], paddingVertical: spacing[24] },
  infoRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[12] },
  infoIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.control,
    backgroundColor: colors.infoTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
});
