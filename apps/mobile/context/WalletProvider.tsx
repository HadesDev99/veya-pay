
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useReactiveClient } from '@dynamic-labs/react-hooks';
import { erc20Abi } from 'viem';
import { arcTestnet } from 'viem/chains';
import type { WalletClient } from 'viem';
import type { ToCircleSmartAccountReturnType } from '@circle-fin/modular-wallets-core';

import { dynamicClient, DYNAMIC_ENVIRONMENT_ID } from '../dynamicClient';
import { bridgeToCircleSmartAccount, CIRCLE_CLIENT_KEY, getArcPublicClient } from '../circle';
import { errMessage, styles } from '../components/ui';
import {
  exchangeDynamicSession,
  clearBackendSession,
  type DynamicSessionUser,
} from '../lib/dynamicSession';
import { probeSessionCookie, type CookieProbeResult } from '../lib/api';
import { deriveProviderHint } from '../lib/socialAuth';
import { USDC_ADDRESS } from '../lib/send';

export type WalletBridgeStatus = 'idle' | 'ensuring-wallet' | 'bridging' | 'ready' | 'error';

export type SessionExchangeStatus = 'idle' | 'exchanging' | 'ready' | 'error';

export type WalletContextValue = {
  sdkLoaded: boolean;
  sdkError: string | null;
  isAuthenticated: boolean;
  email: string | null;
  eoaAddress: string | null;
  mscaAddress: string | null;
  smartAccount: ToCircleSmartAccountReturnType | null;
  balanceAtomic: bigint | null;
  balanceLoading: boolean;
  balanceError: string | null;
  refreshBalance: () => Promise<bigint>;
  status: WalletBridgeStatus;
  statusError: string | null;
  sendOtp: (email: string) => Promise<void>;
  verifyOtp: (code: string) => Promise<void>;
  resendOtp: (email: string) => Promise<void>;
  signInWithGoogle: (redirectPathname?: string) => Promise<void>;
  logout: () => Promise<void>;
  sessionUser: DynamicSessionUser | null;
  sessionStatus: SessionExchangeStatus;
  sessionError: string | null;
  cookieProbe: CookieProbeResult | null;
  retrySessionExchange: () => void;
  updateSessionUsername: (username: string) => void;
};

const WalletContext = createContext<WalletContextValue | null>(null);
const SDK_LOAD_TIMEOUT_MS = 15000;

export function WalletProvider({ children }: { children: ReactNode }) {
  const { auth, wallets, sdk } = useReactiveClient(dynamicClient);
  const missingEnv = DYNAMIC_ENVIRONMENT_ID.length === 0 || CIRCLE_CLIENT_KEY.length === 0;

  const [sdkError, setSdkError] = useState<string | null>(null);
  useEffect(() => {
    if (sdk.loaded) {
      setSdkError(null);
      return;
    }
    if (sdk.error) setSdkError(errMessage(sdk.error));
  }, [sdk.error, sdk.loaded]);

  useEffect(() => {
    if (sdk.loaded || sdk.error) return;
    const timer = setTimeout(() => {
      setSdkError('Dynamic SDK did not finish loading. Check your connection and reopen VeyaPay.');
    }, SDK_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [sdk.error, sdk.loaded]);

  const evmWallet = wallets.userWallets.find((w) => w.chain === 'EVM') ?? wallets.primary;

  const [status, setStatus] = useState<WalletBridgeStatus>('idle');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [smartAccount, setSmartAccount] = useState<ToCircleSmartAccountReturnType | null>(null);
  const [balanceAtomic, setBalanceAtomic] = useState<bigint | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const balanceRequestRef = useRef(0);

  const refreshBalance = useCallback(async (): Promise<bigint> => {
    if (!smartAccount) {
      throw new Error('Smart account is not ready yet.');
    }
    if (!USDC_ADDRESS) {
      setBalanceAtomic(null);
      setBalanceError('USDC balance is unavailable until the Arc Testnet token is configured.');
      throw new Error('Arc Testnet USDC token is not configured.');
    }
    const requestId = ++balanceRequestRef.current;
    setBalanceLoading(true);
    setBalanceError(null);
    try {
      const value = await getArcPublicClient().readContract({
        address: USDC_ADDRESS,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [smartAccount.address],
      });
      const nextBalance = BigInt(value);
      if (requestId === balanceRequestRef.current) setBalanceAtomic(nextBalance);
      return nextBalance;
    } catch {
      if (requestId === balanceRequestRef.current) {
        setBalanceError('USDC balance could not be refreshed. Try again shortly.');
      }
      throw new Error('USDC balance could not be refreshed.');
    } finally {
      if (requestId === balanceRequestRef.current) setBalanceLoading(false);
    }
  }, [smartAccount]);

  useEffect(() => {
    if (!smartAccount) {
      balanceRequestRef.current += 1;
      setBalanceAtomic(null);
      setBalanceLoading(false);
      setBalanceError(null);
      return;
    }
    void refreshBalance().catch(() => undefined);
  }, [refreshBalance, smartAccount]);

  const [sessionUser, setSessionUser] = useState<DynamicSessionUser | null>(null);
  const [sessionStatus, setSessionStatus] = useState<SessionExchangeStatus>('idle');
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [cookieProbe, setCookieProbe] = useState<CookieProbeResult | null>(null);

  const walletEnsureRef = useRef(false);
  useEffect(() => {
    if (!auth.authenticatedUser) {
      walletEnsureRef.current = false;
      return;
    }
    if (walletEnsureRef.current) return;
    if (evmWallet || wallets.embedded.hasWallet) return;
    walletEnsureRef.current = true;
    setStatus('ensuring-wallet');
    setStatusError(null);
    (async () => {
      try {
        const existing = await dynamicClient.wallets.embedded.getWallet();
        if (!existing) {
          await dynamicClient.wallets.embedded.createWallet({ chain: 'Evm' });
        }
      } catch (err) {
        walletEnsureRef.current = false;
        setStatus('error');
        setStatusError(errMessage(err));
      }
    })();
  }, [auth.authenticatedUser, evmWallet, wallets.embedded.hasWallet]);

  const bridgingRef = useRef(false);
  useEffect(() => {
    if (!evmWallet) return;
    if (bridgingRef.current || smartAccount) return;
    bridgingRef.current = true;
    setStatus('bridging');
    setStatusError(null);
    (async () => {
      try {
        const walletClient: WalletClient = await dynamicClient.viem.createWalletClient({
          wallet: evmWallet,
          chain: arcTestnet,
        });
        const account = await bridgeToCircleSmartAccount(walletClient);
        setSmartAccount(account);
        setStatus('ready');
      } catch (err) {
        bridgingRef.current = false;
        setStatus('error');
        setStatusError(errMessage(err));
      }
    })();
  }, [evmWallet, smartAccount]);

  const sessionAttemptedRef = useRef(false);
  const [sessionRetryNonce, setSessionRetryNonce] = useState(0);
  useEffect(() => {
    if (status !== 'ready' || !smartAccount) return;
    if (sessionUser || sessionAttemptedRef.current) return;
    sessionAttemptedRef.current = true;
    setSessionStatus('exchanging');
    setSessionError(null);
    (async () => {
      try {
        const accessToken = dynamicClient.auth.token;
        if (!accessToken) {
          throw new Error(
            'Could not get the Dynamic token (auth.token is empty) — sign out and sign in again.',
          );
        }
        const user = await exchangeDynamicSession({
          accessToken,
          mscaAddress: smartAccount.address,
          provider: deriveProviderHint(
            dynamicClient.auth.authenticatedUser?.verifiedCredentials,
            dynamicClient.auth.authenticatedUser?.lastVerifiedCredentialId,
          ),
        });
        setSessionUser(user);
        setSessionStatus('ready');
        const probe = await probeSessionCookie().catch((probeErr: unknown) => ({
          ok: false,
          detail: `Could not verify the cookie: ${errMessage(probeErr)}`,
        }));
        setCookieProbe(probe);
      } catch (err) {
        setSessionStatus('error');
        setSessionError(errMessage(err));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, smartAccount, sessionUser, sessionRetryNonce]);

  function retrySessionExchange() {
    sessionAttemptedRef.current = false;
    setSessionStatus('idle');
    setSessionError(null);
    setSessionRetryNonce((n) => n + 1);
  }

  function updateSessionUsername(username: string) {
    setSessionUser((prev) => (prev ? { ...prev, username } : prev));
  }

  async function sendOtp(emailInput: string) {
    await dynamicClient.auth.email.sendOTP(emailInput.trim());
  }

  async function verifyOtp(code: string) {
    await dynamicClient.auth.email.verifyOTP(code.trim());
  }

  async function resendOtp(emailInput: string) {
    try {
      await dynamicClient.auth.email.resendOTP();
    } catch (err) {
      const message = errMessage(err).toLowerCase();
      const verificationExpired = message.includes('invalid_email_verification')
        || message.includes('invalid email verification process');
      if (!verificationExpired) throw err;

      await dynamicClient.auth.email.sendOTP(emailInput.trim());
    }
  }

  async function signInWithGoogle(redirectPathname?: string) {
    await dynamicClient.auth.social.connect({
      provider: 'google',
      ...(redirectPathname ? { redirectPathname } : {}),
    });
  }

  async function logout() {
    await dynamicClient.auth.logout();
    balanceRequestRef.current += 1;
    setSmartAccount(null);
    setBalanceAtomic(null);
    setBalanceLoading(false);
    setBalanceError(null);
    setStatus('idle');
    setStatusError(null);
    walletEnsureRef.current = false;
    bridgingRef.current = false;
    sessionAttemptedRef.current = false;
    setSessionUser(null);
    setSessionStatus('idle');
    setSessionError(null);
    setCookieProbe(null);
    await clearBackendSession();
  }

  const value = useMemo<WalletContextValue>(
    () => ({
      sdkLoaded: sdk.loaded,
      sdkError,
      isAuthenticated: Boolean(auth.authenticatedUser),
      email: auth.authenticatedUser?.email ?? null,
      eoaAddress: evmWallet?.address ?? null,
      mscaAddress: smartAccount?.address ?? null,
      smartAccount,
      balanceAtomic,
      balanceLoading,
      balanceError,
      refreshBalance,
      status,
      statusError,
      sendOtp,
      verifyOtp,
      resendOtp,
      signInWithGoogle,
      logout,
      sessionUser,
      sessionStatus,
      sessionError,
      cookieProbe,
      retrySessionExchange,
      updateSessionUsername,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      sdk.loaded,
      sdkError,
      auth.authenticatedUser,
      evmWallet,
      smartAccount,
      balanceAtomic,
      balanceLoading,
      balanceError,
      refreshBalance,
      status,
      statusError,
      sessionUser,
      sessionStatus,
      sessionError,
      cookieProbe,
    ],
  );

  if (missingEnv) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>
          Missing EXPO_PUBLIC_DYNAMIC_ENVIRONMENT_ID or EXPO_PUBLIC_CIRCLE_CLIENT_KEY.{'\n'}
          Xem apps/mobile/.env.example.
        </Text>
      </View>
    );
  }

  return (
    <WalletContext.Provider value={value}>
      {}
      <dynamicClient.reactNative.WebView />
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error('useWallet must be called inside <WalletProvider>.');
  }
  return ctx;
}
