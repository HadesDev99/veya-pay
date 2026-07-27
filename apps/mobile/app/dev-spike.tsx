// D-011 SPIKE: "Circle-in-RN". Màn hình spike gốc (trước đây là App.tsx ở
// root), giữ NGUYÊN logic đã PASS end-to-end trên Arc Testnet (xem
// apps/mobile/README.md: (a) login email OTP qua Dynamic, (b) hiện canonical EOA
// + địa chỉ MSCA, (c) nút gửi 1 sponsored userOp test. Log từng bước ra UI,
// không nuốt lỗi.
//
// Khác với App.tsx gốc CHỈ 2 chỗ (do chuyển thành 1 route trong app nhiều
// màn thay vì màn duy nhất, xem apps/mobile/context/WalletProvider.tsx):
//   1. KHÔNG tự mount <dynamicClient.reactNative.WebView /> nữa - WalletProvider
//      (bọc toàn app ở app/_layout.tsx) đã mount đúng 1 lần ở cấp root, sống
//      suốt vòng đời app bất kể đang ở tab/route nào. Mount thêm ở đây sẽ tạo
//      webview thứ 2 cho cùng 1 dynamicClient, không cần thiết.
//   2. Bỏ nhánh early-return "thiếu env" - WalletProvider đã chặn ở cấp toàn
//      app (route này không bao giờ mount được nếu thiếu env), giữ lại sẽ là
//      dead code.
// Toàn bộ effect/handler bên dưới vẫn tự chạy độc lập qua chính
// useReactiveClient(dynamicClient) của màn này (không phụ thuộc
// WalletProvider), đúng tinh thần "màn spike giữ nguyên" của task MB1.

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

  // ─── Bước 1: SDK init (webview bridge) ─────────────────────────────────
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

  // ─── Email / OTP form state ─────────────────────────────────────────────
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  async function handleSendOtp() {
    if (!email.trim()) {
      pushStep('Gửi mã OTP', 'error', 'Email không được để trống.');
      return;
    }
    setSendingOtp(true);
    try {
      await dynamicClient.auth.email.sendOTP(email.trim());
      setOtpSent(true);
      pushStep('Gửi mã OTP', 'ok', `Đã gửi tới ${email.trim()}`);
    } catch (err) {
      pushStep('Gửi mã OTP', 'error', errMessage(err));
    } finally {
      setSendingOtp(false);
    }
  }

  async function handleVerifyOtp() {
    if (!otp.trim()) {
      pushStep('Xác thực OTP', 'error', 'Mã OTP không được để trống.');
      return;
    }
    setVerifyingOtp(true);
    try {
      await dynamicClient.auth.email.verifyOTP(otp.trim());
      pushStep('Xác thực OTP', 'ok');
      // authenticatedUser sẽ cập nhật reactive qua useReactiveClient, effect
      // bên dưới lo tiếp phần ví.
    } catch (err) {
      pushStep('Xác thực OTP', 'error', errMessage(err));
    } finally {
      setVerifyingOtp(false);
    }
  }

  async function handleResendOtp() {
    try {
      dynamicClient.auth.email.resendOTP();
      pushStep('Gửi lại mã OTP', 'ok');
    } catch (err) {
      pushStep('Gửi lại mã OTP', 'error', errMessage(err));
    }
  }

  // Dùng chung cho bước 2 (ensure wallet) và bước 3 (bridge). Đọc trực tiếp từ
  // wallets.userWallets/primary (reactive) - đây là tín hiệu đã quan sát thực
  // tế là đáng tin cậy: hiện đúng địa chỉ EOA ngay cả ở lần chạy mà
  // wallets.embedded.hasWallet còn sai (xem README "Blocker #3").
  const evmWallet = wallets.userWallets.find((w) => w.chain === 'EVM') ?? wallets.primary;

  // ─── Bước 2: sau khi Dynamic auth xong -> đảm bảo có embedded wallet ────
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
      pushStep('Đăng nhập Dynamic thành công', 'ok', auth.authenticatedUser.email ?? undefined);
    }
    if (walletEnsureRef.current) return;
    // FIX (test tay lần 2, theo góp ý điều phối): TRƯỚC ĐÂY chỉ gate bằng
    // wallets.embedded.hasWallet - cờ này quan sát thực tế có thể chưa kịp
    // đồng bộ ngay sau login dù ví EVM đã tồn tại thật (user tạo ví từ web).
    // Bằng chứng: log "Canonical EOA sẵn sàng" hiện đúng địa chỉ 0x91de4...
    // ngay cả ở lần createWallet() fail "Chain is required" / "already
    // exists" - nghĩa là wallets.userWallets/primary đã có dữ liệu đúng trước
    // khi hasWallet phản ánh kịp. Docs Dynamic RN
    // (react-native/reference/wallets/embedded-wallets, ví dụ
    // "Creating and Getting the Wallet") cũng check CẢ HAI
    // (`wallet && wallets.embedded.hasWallet`), không chỉ hasWallet đơn lẻ.
    // Web xử lý đúng pattern này bằng getChainsMissingWaasWalletAccounts()
    // trước khi tạo (xem mobile WalletProvider session effect) - ở đây
    // dùng evmWallet (đã có) + hasWallet làm tín hiệu "đã có ví", CHỈ tạo mới
    // khi cả 2 đều không nhận diện được ví nào.
    if (evmWallet || wallets.embedded.hasWallet) return;
    walletEnsureRef.current = true;
    (async () => {
      pushStep('Tạo embedded wallet (WaaS)', 'pending');
      try {
        // Round-trip await thật (không chỉ đọc state reactive có thể chưa
        // sync) ngay trước khi tạo - lớp phòng thủ cuối để không tạo trùng ví
        // đã tồn tại, dùng đúng API Dynamic liệt kê (getWallet trả về
        // BaseWallet | null, xem @dynamic-labs/webview-messages
        // EmbeddedWalletsModuleMessages).
        const existing = await dynamicClient.wallets.embedded.getWallet();
        if (existing) {
          pushStep('Tạo embedded wallet (WaaS)', 'ok', `Ví đã có sẵn: ${existing.address}`);
        } else {
          // FIX (test tay lần 1): createWallet() không tham số fail với lỗi
          // thật "Chain is required to create a V3 wallet" (xác nhận qua
          // Metro log, KHÔNG PHẢI ở bước bridge như chẩn đoán ban đầu). `chain`
          // ở đây là keyof EmbeddedWalletChainEnum ('Evm'/'Sol'/'Sui'/...),
          // một họ VM, KHÁC evmNetworks (khai báo network cụ thể ở
          // dynamicClient.ts). Cần cả 2: chain: 'Evm' để tạo được ví,
          // evmNetworks để bridge sau đó nhận đúng Arc Testnet. Xem README
          // "Blocker #2".
          await dynamicClient.wallets.embedded.createWallet({ chain: 'Evm' });
          pushStep('Tạo embedded wallet (WaaS)', 'ok');
        }
      } catch (err) {
        walletEnsureRef.current = false;
        pushStep('Tạo embedded wallet (WaaS)', 'error', errMessage(err));
      }
    })();
  }, [auth.authenticatedUser, evmWallet, wallets.embedded.hasWallet, pushStep]);

  // ─── Bước 3: có canonical EOA -> bridge sang Circle Modular Smart Account ─
  const [smartAccount, setSmartAccount] = useState<ToCircleSmartAccountReturnType | null>(null);
  const bridgingRef = useRef(false);
  const eoaLoggedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!evmWallet) return;
    if (eoaLoggedRef.current !== evmWallet.address) {
      eoaLoggedRef.current = evmWallet.address;
      pushStep('Canonical EOA (embedded wallet) sẵn sàng', 'ok', evmWallet.address);
    }
    if (bridgingRef.current || smartAccount) return;
    bridgingRef.current = true;
    (async () => {
      pushStep('Bridge sang Circle Modular Smart Account', 'pending');
      try {
        // LƯU Ý: docs Dynamic RN ghi createWalletClient trả về WalletClient
        // đồng bộ, nhưng type thật (SDK 4.93.0) trả Promise<WalletClient>.
        // await mới đúng, thiếu await sẽ FAIL tsc --noEmit (đã gặp, xem README).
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

  // ─── Bước 4: gửi 1 sponsored userOp test (thủ công, theo yêu cầu spike) ──
  const [sendingUserOp, setSendingUserOp] = useState(false);
  const [userOpResult, setUserOpResult] = useState<{ userOpHash: string; txHash: string } | null>(
    null,
  );

  async function handleSendTestUserOp() {
    if (!smartAccount) return;
    setSendingUserOp(true);
    pushStep('Gửi sponsored userOp test', 'pending');
    try {
      const result = await sendPingUserOp(smartAccount);
      setUserOpResult(result);
      pushStep('Gửi sponsored userOp test', 'ok', result.txHash);
    } catch (err) {
      pushStep('Gửi sponsored userOp test', 'error', errMessage(err));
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

        <Section title="Trạng thái SDK">
          <Row label="SDK loaded" value={sdk.loaded ? 'true' : 'false'} />
          <Row label="Environment ID" value={shorten(DYNAMIC_ENVIRONMENT_ID)} />
        </Section>

        {!auth.authenticatedUser && (
          <Section title="Đăng nhập (Email OTP)">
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
                <Button label="Gửi mã OTP" onPress={handleSendOtp} loading={sendingOtp} />
              </>
            ) : (
              <>
                <Text style={styles.hint}>Đã gửi mã 6 số tới {email.trim()}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="123456"
                  keyboardType="number-pad"
                  value={otp}
                  onChangeText={setOtp}
                />
                <Button label="Xác thực" onPress={handleVerifyOtp} loading={verifyingOtp} />
                <Button label="Gửi lại mã" onPress={handleResendOtp} variant="ghost" />
                <Button
                  label="Đổi email khác"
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
          <Section title="Ví">
            <Row label="Canonical EOA" value={evmWallet?.address ?? 'đang chờ…'} mono />
            <Row label="Circle MSCA" value={smartAccount?.address ?? 'đang chờ…'} mono />
            {smartAccount && (
              <Button
                label="Xem MSCA trên Arcscan"
                onPress={() => Linking.openURL(ARCSCAN_ADDRESS_URL(smartAccount.address))}
                variant="ghost"
              />
            )}
          </Section>
        )}

        {smartAccount && (
          <Section title="Sponsored userOp test">
            <Text style={styles.hint}>
              Gửi 1 userOp vô hại (0 native token cho chính smart account) qua bundler/paymaster
              Circle trên Arc Testnet.
            </Text>
            <Button
              label="Gửi sponsored userOp test"
              onPress={handleSendTestUserOp}
              loading={sendingUserOp}
            />
            {userOpResult && (
              <>
                <Row label="userOpHash" value={userOpResult.userOpHash} mono />
                <Row label="txHash" value={userOpResult.txHash} mono />
                <Button
                  label="Xem tx trên Arcscan"
                  onPress={() => Linking.openURL(ARCSCAN_TX_URL(userOpResult.txHash))}
                  variant="ghost"
                />
              </>
            )}
          </Section>
        )}

        {auth.authenticatedUser && <Button label="Đăng xuất / reset spike" onPress={handleReset} variant="ghost" />}

        <Section title="Log từng bước">
          {steps.length === 0 && <Text style={styles.hint}>Chưa có bước nào.</Text>}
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

// Style riêng của màn spike (log từng bước) - không dùng chung với màn khác
// nên không đưa vào components/ui.tsx.
const localStyles = StyleSheet.create({
  scroll: { padding: 20, paddingTop: 64, paddingBottom: 48, gap: 16 },
  logRow: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  logLabel: { color: '#fff', fontSize: 13 },
  logDetail: { color: '#8ea0b5', fontSize: 11, marginTop: 2 },
  logIconOk: { color: '#37d67a', fontSize: 14, width: 18 },
  logIconError: { color: '#ff6b6b', fontSize: 14, width: 18 },
  logIconPending: { color: '#f5c453', fontSize: 14, width: 18 },
});
