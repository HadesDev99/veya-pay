// MB1: module hoá logic ví từ apps/mobile/App.tsx spike (đã PASS end-to-end trên
// Arc Testnet) thành 1 context/provider dùng chung mọi
// màn, thay vì mỗi màn tự lặp lại effect login/ensure-wallet/bridge (nếu
// không dùng chung, Home/Send/Activity mount song song sẽ tự chạy tay
// createWallet()/bridge riêng lẻ, dễ đụng race condition tạo trùng ví).
//
// Giữ nguyên đúng thứ tự/điều kiện của spike:
//   Dynamic email OTP -> auth.authenticatedUser (reactive)
//   -> ensure wallet: round-trip getWallet() trước khi createWallet({chain:'Evm'})
//   -> dynamicClient.viem.createWalletClient({wallet, chain}) [ASYNC, xem README
//      "Phát hiện quan trọng #2" - docs sai, thiếu await sẽ fail tsc]
//   -> bridgeToCircleSmartAccount -> Circle MSCA cố định
//
// WebView bắt buộc của Dynamic RN (chạy nền cho SDK, xem docs Dynamic RN)
// được mount Ở ĐÂY (1 lần, cấp provider) thay vì trong từng màn như spike cũ:
// spike chỉ có 1 màn nên không thành vấn đề, nhưng với nhiều tab/route, mount
// theo từng màn sẽ unmount/remount WebView khi chuyển tab, có thể làm gãy
// cầu nối SDK. Đặt ở provider (luôn mount tại root layout) đảm bảo sống suốt
// vòng đời app bất kể đang ở tab/route nào.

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

// MB2: trạng thái đổi phiên Dynamic -> session backend VeyaPay, tách khỏi
// WalletBridgeStatus (bridge Circle) vì đây là bước KẾ TIẾP, phụ thuộc smart
// account đã sẵn sàng chứ không phải một phần của bridge.
export type SessionExchangeStatus = 'idle' | 'exchanging' | 'ready' | 'error';

export type WalletContextValue = {
  sdkLoaded: boolean;
  sdkError: string | null;
  isAuthenticated: boolean;
  email: string | null;
  eoaAddress: string | null;
  mscaAddress: string | null;
  /** MB3: object smart account Circle thật (không chỉ địa chỉ) — cần để ký
   *  userOp (transferDirect/depositClaim, xem apps/mobile/lib/send.ts). null cho
   *  tới khi status === 'ready'. */
  smartAccount: ToCircleSmartAccountReturnType | null;
  /** Authoritative Arc Testnet USDC balance for the current smart account. */
  balanceAtomic: bigint | null;
  balanceLoading: boolean;
  balanceError: string | null;
  /** Re-read the confirmed Arc Testnet USDC balance for the canonical smart account. */
  refreshBalance: () => Promise<bigint>;
  status: WalletBridgeStatus;
  statusError: string | null;
  sendOtp: (email: string) => Promise<void>;
  verifyOtp: (code: string) => Promise<void>;
  resendOtp: (email: string) => Promise<void>;
  /** MB9: Google social login. Mở tab OAuth (expo-web-browser) rồi deep link về
   *  app; THROW khi fail để màn gọi tự hiện InlineAlert thân thiện (xem
   *  lib/socialAuth.ts socialAuthErrorMessage). `redirectPathname` là route
   *  expo-router muốn quay lại — truyền usePathname() của màn đang đứng để
   *  tránh nháy màn hình trên iOS (docstring của SDK). */
  signInWithGoogle: (redirectPathname?: string) => Promise<void>;
  logout: () => Promise<void>;
  // MB2: session backend từ Dynamic identity đã verify + onboarding.
  sessionUser: DynamicSessionUser | null;
  sessionStatus: SessionExchangeStatus;
  sessionError: string | null;
  /** Kết quả tự kiểm tra thực nghiệm cookie RN fetch có giữ được không (xem
   *  apps/mobile/lib/api.ts probeSessionCookie). null = chưa chạy được lần nào. */
  cookieProbe: CookieProbeResult | null;
  /** User bấm để thử lại sau lỗi (KHÔNG tự động retry, tránh retry storm —
   *  cùng nguyên tắc attemptedRef của mobile WalletProvider session effect). */
  retrySessionExchange: () => void;
  /** Cập nhật local sau khi registerUsername thành công, để Home hiện ngay
   *  không cần round-trip lại (server đã trả username mới trong response). */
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

  // Tín hiệu "đã có ví EVM" đáng tin cậy hơn wallets.embedded.hasWallet đơn lẻ
  // (xem README Blocker #3): hasWallet có thể chưa kịp sync ngay sau login dù
  // ví đã tồn tại thật.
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

  // MB2: state đổi phiên Dynamic -> session backend VeyaPay (xem effect bên
  // dưới bridging effect) + kết quả tự kiểm tra cookie.
  const [sessionUser, setSessionUser] = useState<DynamicSessionUser | null>(null);
  const [sessionStatus, setSessionStatus] = useState<SessionExchangeStatus>('idle');
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [cookieProbe, setCookieProbe] = useState<CookieProbeResult | null>(null);

  // Bước: sau khi Dynamic auth xong -> đảm bảo có embedded wallet.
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
        // Round-trip await thật trước khi tạo, tránh tạo trùng ví đã tồn tại
        // (xem README Blocker #3, lớp phòng thủ thứ 2).
        const existing = await dynamicClient.wallets.embedded.getWallet();
        if (!existing) {
          // chain: 'Evm' bắt buộc (xem README Blocker #2), không có default
          // khi project chỉ khai báo evmNetworks tuỳ biến (Arc Testnet).
          await dynamicClient.wallets.embedded.createWallet({ chain: 'Evm' });
        }
      } catch (err) {
        walletEnsureRef.current = false;
        setStatus('error');
        setStatusError(errMessage(err));
      }
    })();
  }, [auth.authenticatedUser, evmWallet, wallets.embedded.hasWallet]);

  // Bước: có canonical EOA -> bridge sang Circle Modular Smart Account.
  const bridgingRef = useRef(false);
  useEffect(() => {
    if (!evmWallet) return;
    if (bridgingRef.current || smartAccount) return;
    bridgingRef.current = true;
    setStatus('bridging');
    setStatusError(null);
    (async () => {
      try {
        // PHẢI await: type thật trả Promise<WalletClient>, docs Dynamic RN ghi
        // sai là đồng bộ (xem README "Phát hiện quan trọng #2").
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

  // MB2: có Circle MSCA sẵn sàng (status === 'ready') -> đổi phiên Dynamic lấy
  // session backend VeyaPay không yêu cầu chữ ký bổ sung
  // (xem apps/mobile/lib/dynamicSession.ts). sessionRetryNonce đổi mới khi user bấm
  // retrySessionExchange (state khác không đổi ở lần retry, cần 1 dependency
  // riêng để effect chạy lại).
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
            'Không lấy được token Dynamic (auth.token rỗng) — thử đăng xuất/đăng nhập lại.',
          );
        }
        const user = await exchangeDynamicSession({
          accessToken,
          mscaAddress: smartAccount.address,
          // MB9: hint phải khớp phương thức đăng nhập THẬT. Server chốt provider
          // theo bằng chứng trong JWT và trả 422 khi hint không có bằng chứng
          // (apps/api/lib/dynamicCredential.ts resolveProvenProvider) ⇒ hardcode
          // 'email_otp' như trước sẽ làm user login Google fail ngay ở bước này.
          // null (không xác định được) ⇒ bỏ hẳn field, để server tự suy từ bằng
          // chứng — an toàn hơn đoán bừa. Đọc thẳng từ client (không qua biến
          // render) để chắc chắn lấy đúng credentials mới nhất, cùng cách với
          // auth.token ở trên.
          provider: deriveProviderHint(
            dynamicClient.auth.authenticatedUser?.verifiedCredentials,
            dynamicClient.auth.authenticatedUser?.lastVerifiedCredentialId,
          ),
        });
        setSessionUser(user);
        setSessionStatus('ready');
        // Kiểm tra thực nghiệm cookie NGAY sau exchange (xem apps/mobile/lib/api.ts).
        // Không để lỗi probe che mất việc exchange đã thành công.
        const probe = await probeSessionCookie().catch((probeErr: unknown) => ({
          ok: false,
          detail: `Không kiểm tra được cookie: ${errMessage(probeErr)}`,
        }));
        setCookieProbe(probe);
      } catch (err) {
        // KHÔNG reset sessionAttemptedRef ở đây (cùng nguyên tắc attemptedRef
        // của mobile WalletProvider session effect): chặn effect tự retry
        // storm khi lỗi (vd audience mismatch sẽ lỗi lặp lại y hệt mỗi lần).
        // Chỉ retrySessionExchange (user bấm nút) mới cho thử lại.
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
    // auth.authenticatedUser cập nhật reactive qua useReactiveClient, các
    // effect ensure-wallet/bridge ở trên tự chạy tiếp, không cần gọi tay.
  }

  async function resendOtp(emailInput: string) {
    try {
      await dynamicClient.auth.email.resendOTP();
    } catch (err) {
      const message = errMessage(err).toLowerCase();
      const verificationExpired = message.includes('invalid_email_verification')
        || message.includes('invalid email verification process');
      if (!verificationExpired) throw err;

      // Dynamic resendOTP() phụ thuộc verification UUID của sendOTP() gần nhất.
      // Nếu user để màn OTP mở đến khi UUID hết hạn, tạo một verification flow
      // mới cho đúng email thay vì bắt họ quay lại và nhập lại thủ công.
      await dynamicClient.auth.email.sendOTP(emailInput.trim());
    }
  }

  // MB9: KHÔNG có bước "sau khi thành công thì làm gì" ở đây — và đó là chủ ý.
  // connect() resolve xong thì auth.authenticatedUser đổi qua useReactiveClient,
  // đúng y hệt verifyOtp; các effect ensure-wallet -> bridge Circle -> exchange
  // session ở trên tự chạy tiếp. Google hội tụ về đúng đường của email OTP, không
  // nhân bản luồng.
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
    // MB2: dọn session VeyaPay + xoá cookie backend (best-effort — endpoint
    // DELETE /api/auth/session dùng chung với luồng passkey, chỉ xoá cookie
    // theo tên, không quan tâm nó được tạo bởi luồng nào). Không dọn thì Home
    // có thể thoáng hiện lại username của identity cũ nếu user đăng nhập lại
    // bằng 1 identity Dynamic khác trước khi effect exchange mới kịp chạy.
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
          Thiếu EXPO_PUBLIC_DYNAMIC_ENVIRONMENT_ID hoặc EXPO_PUBLIC_CIRCLE_CLIENT_KEY.{'\n'}
          Xem apps/mobile/.env.example.
        </Text>
      </View>
    );
  }

  return (
    <WalletContext.Provider value={value}>
      {/* Bắt buộc theo docs Dynamic RN: webview chạy nền cho SDK, không ẩn đi */}
      <dynamicClient.reactNative.WebView />
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error('useWallet phải được gọi bên trong <WalletProvider>.');
  }
  return ctx;
}
