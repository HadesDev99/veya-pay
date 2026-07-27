
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useReactiveClient } from '@dynamic-labs/react-hooks';
import { arcTestnet } from 'viem/chains';
import type { WalletClient } from 'viem';
import type { ToCircleSmartAccountReturnType } from '@circle-fin/modular-wallets-core';

import { dynamicClient, DYNAMIC_ENVIRONMENT_ID } from '../dynamicClient';
import {
  ARCSCAN_ADDRESS_URL,
  ARCSCAN_TX_URL,
  bridgeToCircleSmartAccount,
  sendPingUserOp,
} from '../circle';
import { Button, Row, Section, errMessage, styles } from '../components/ui';

type StepStatus = 'pending' | 'ok' | 'error';
type Step = { id: string; label: string; status: StepStatus; detail?: string };

let stepSeq = 0;
function newStep(label: string, status: StepStatus, detail?: string): Step {
  stepSeq += 1;
  return { id: `${Date.now()}-${stepSeq}`, label, status, detail };
}

export default function DevSpikeScreen() {
  const { auth, wallets, sdk } = useReactiveClient(dynamicClient);

  const [steps, setSteps] = useState<Step[]>([]);
  const pushStep = useCallback((label: string, status: StepStatus, detail?: string) => {
    setSteps((prev) => [...prev, newStep(label, status, detail)]);
  }, []);

  const initLoggedRef = useRef(false);
  useEffect(() => {
    if (sdk.loaded && !initLoggedRef.current) {
      initLoggedRef.current = true;
      pushStep('Dynamic SDK init (webview bridge)', 'ok');
    }
    if (sdk.error) {
      pushStep('Dynamic SDK init (webview bridge)', 'error', String(sdk.error.message ?? sdk.error));
    }
  }, [sdk.loaded, sdk.error, pushStep]);

  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  async function handleSendOtp() {
    if (!email.trim()) {
      pushStep('Send OTP', 'error', 'Email cannot be empty.');
      return;
    }
    setSendingOtp(true);
    try {
      await dynamicClient.auth.email.sendOTP(email.trim());
      setOtpSent(true);
      pushStep('Send OTP', 'ok', `Sent to ${email.trim()}`);
    } catch (err) {
      pushStep('Send OTP', 'error', errMessage(err));
    } finally {
      setSendingOtp(false);
    }
  }

  async function handleVerifyOtp() {
    if (!otp.trim()) {
      pushStep('Verify OTP', 'error', 'OTP cannot be empty.');
      return;
    }
    setVerifyingOtp(true);
    try {
      await dynamicClient.auth.email.verifyOTP(otp.trim());
      pushStep('Verify OTP', 'ok');
    } catch (err) {
      pushStep('Verify OTP', 'error', errMessage(err));
    } finally {
      setVerifyingOtp(false);
    }
  }

  async function handleResendOtp() {
    try {
      dynamicClient.auth.email.resendOTP();
      pushStep('Resend OTP', 'ok');
    } catch (err) {
      pushStep('Resend OTP', 'error', errMessage(err));
    }
  }

  const evmWallet = wallets.userWallets.find((w) => w.chain === 'EVM') ?? wallets.primary;

  const authLoggedRef = useRef(false);
  const walletEnsureRef = useRef(false);
  useEffect(() => {
    if (!auth.authenticatedUser) {
      authLoggedRef.current = false;
      walletEnsureRef.current = false;
      return;
    }
    if (!authLoggedRef.current) {
      authLoggedRef.current = true;
      pushStep('Dynamic sign-in succeeded', 'ok', auth.authenticatedUser.email ?? undefined);
    }
    if (walletEnsureRef.current) return;
    if (evmWallet || wallets.embedded.hasWallet) return;
    walletEnsureRef.current = true;
    (async () => {
      pushStep('Create embedded wallet (WaaS)', 'pending');
      try {
        const existing = await dynamicClient.wallets.embedded.getWallet();
        if (existing) {
          pushStep('Create embedded wallet (WaaS)', 'ok', `Existing wallet: ${existing.address}`);
        } else {
          await dynamicClient.wallets.embedded.createWallet({ chain: 'Evm' });
          pushStep('Create embedded wallet (WaaS)', 'ok');
        }
      } catch (err) {
        walletEnsureRef.current = false;
        pushStep('Create embedded wallet (WaaS)', 'error', errMessage(err));
      }
    })();
  }, [auth.authenticatedUser, evmWallet, wallets.embedded.hasWallet, pushStep]);

  const [smartAccount, setSmartAccount] = useState<ToCircleSmartAccountReturnType | null>(null);
  const bridgingRef = useRef(false);
  const eoaLoggedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!evmWallet) return;
    if (eoaLoggedRef.current !== evmWallet.address) {
      eoaLoggedRef.current = evmWallet.address;
      pushStep('Canonical EOA (embedded wallet) ready', 'ok', evmWallet.address);
    }
    if (bridgingRef.current || smartAccount) return;
    bridgingRef.current = true;
    (async () => {
      pushStep('Bridge sang Circle Modular Smart Account', 'pending');
      try {
        const walletClient: WalletClient = await dynamicClient.viem.createWalletClient({
          wallet: evmWallet,
          chain: arcTestnet,
        });
        const account = await bridgeToCircleSmartAccount(walletClient);
        setSmartAccount(account);
        pushStep('Bridge sang Circle Modular Smart Account', 'ok', account.address);
      } catch (err) {
        bridgingRef.current = false;
        pushStep('Bridge sang Circle Modular Smart Account', 'error', errMessage(err));
      }
    })();
  }, [evmWallet, smartAccount, pushStep]);

  const [sendingUserOp, setSendingUserOp] = useState(false);
  const [userOpResult, setUserOpResult] = useState<{ userOpHash: string; txHash: string } | null>(
    null,
  );

  async function handleSendTestUserOp() {
    if (!smartAccount) return;
    setSendingUserOp(true);
    pushStep('Send sponsored userOp test', 'pending');
    try {
      const result = await sendPingUserOp(smartAccount);
      setUserOpResult(result);
      pushStep('Send sponsored userOp test', 'ok', result.txHash);
    } catch (err) {
      pushStep('Send sponsored userOp test', 'error', errMessage(err));
    } finally {
      setSendingUserOp(false);
    }
  }

  function handleReset() {
    dynamicClient.auth.logout().catch(() => {});
    setEmail('');
    setOtp('');
    setOtpSent(false);
    setSmartAccount(null);
    setUserOpResult(null);
    bridgingRef.current = false;
    eoaLoggedRef.current = null;
    setSteps([]);
    stepSeq = 0;
  }

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={localStyles.scroll}>
        <Text style={styles.title}>VeyaPay: D-011 mobile spike</Text>
        <Text style={styles.subtitle}>Circle-in-RN: Dynamic embedded EOA → Circle MSCA</Text>

        <Section title="SDK status">
          <Row label="SDK loaded" value={sdk.loaded ? 'true' : 'false'} />
          <Row label="Environment ID" value={shorten(DYNAMIC_ENVIRONMENT_ID)} />
        </Section>

        {!auth.authenticatedUser && (
          <Section title="Sign in (Email OTP)">
            {!otpSent ? (
              <>
                <TextInput
                  style={styles.input}
                  placeholder="you@email.com"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                />
                <Button label="Send OTP" onPress={handleSendOtp} loading={sendingOtp} />
              </>
            ) : (
              <>
                <Text style={styles.hint}>A 6-digit code was sent to {email.trim()}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="123456"
                  keyboardType="number-pad"
                  value={otp}
                  onChangeText={setOtp}
                />
                <Button label="Verify" onPress={handleVerifyOtp} loading={verifyingOtp} />
                <Button label="Resend code" onPress={handleResendOtp} variant="ghost" />
                <Button
                  label="Use a different email"
                  onPress={() => {
                    setOtpSent(false);
                    setOtp('');
                  }}
                  variant="ghost"
                />
              </>
            )}
          </Section>
        )}

        {auth.authenticatedUser && (
          <Section title="Wallet">
            <Row label="Canonical EOA" value={evmWallet?.address ?? 'pending…'} mono />
            <Row label="Circle MSCA" value={smartAccount?.address ?? 'pending…'} mono />
            {smartAccount && (
              <Button
                label="View MSCA on Arcscan"
                onPress={() => Linking.openURL(ARCSCAN_ADDRESS_URL(smartAccount.address))}
                variant="ghost"
              />
            )}
          </Section>
        )}

        {smartAccount && (
          <Section title="Sponsored userOp test">
            <Text style={styles.hint}>
              Send a harmless userOp (0 native tokens to the smart account itself) through the Circle
              bundler/paymaster on Arc Testnet.
            </Text>
            <Button
              label="Send sponsored userOp test"
              onPress={handleSendTestUserOp}
              loading={sendingUserOp}
            />
            {userOpResult && (
              <>
                <Row label="userOpHash" value={userOpResult.userOpHash} mono />
                <Row label="txHash" value={userOpResult.txHash} mono />
                <Button
                  label="View transaction on Arcscan"
                  onPress={() => Linking.openURL(ARCSCAN_TX_URL(userOpResult.txHash))}
                  variant="ghost"
                />
              </>
            )}
          </Section>
        )}

        {auth.authenticatedUser && <Button label="Sign out / reset spike" onPress={handleReset} variant="ghost" />}

        <Section title="Step log">
          {steps.length === 0 && <Text style={styles.hint}>No steps yet.</Text>}
          {steps.map((s) => (
            <View key={s.id} style={localStyles.logRow}>
              <Text style={statusStyle(s.status)}>{statusIcon(s.status)}</Text>
              <View style={{ flex: 1 }}>
                <Text style={localStyles.logLabel}>{s.label}</Text>
                {s.detail && <Text style={localStyles.logDetail}>{s.detail}</Text>}
              </View>
            </View>
          ))}
        </Section>
      </ScrollView>
    </View>
  );
}

function shorten(value: string): string {
  if (value.length <= 14) return value;
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}

function statusIcon(status: StepStatus): string {
  if (status === 'ok') return '✓';
  if (status === 'error') return '✕';
  return '…';
}

function statusStyle(status: StepStatus) {
  if (status === 'ok') return localStyles.logIconOk;
  if (status === 'error') return localStyles.logIconError;
  return localStyles.logIconPending;
}

const localStyles = StyleSheet.create({
  scroll: { padding: 20, paddingTop: 64, paddingBottom: 48, gap: 16 },
  logRow: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  logLabel: { color: '#fff', fontSize: 13 },
  logDetail: { color: '#8ea0b5', fontSize: 11, marginTop: 2 },
  logIconOk: { color: '#37d67a', fontSize: 14, width: 18 },
  logIconError: { color: '#ff6b6b', fontSize: 14, width: 18 },
  logIconPending: { color: '#f5c453', fontSize: 14, width: 18 },
});
