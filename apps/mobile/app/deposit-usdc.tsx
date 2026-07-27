import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Clipboard,
  Linking,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';
import { erc20Abi, type Address, type Hex } from 'viem';

import { ARCSCAN_TX_URL, getArcReadClient } from '../circle';
import {
  AppHeader,
  AppScreen,
  AppText,
  Button,
  GlassCard,
  IconButton,
  IconGlyph,
  InlineAlert,
  StatusPill,
} from '../components/design';
import { useWallet } from '../context/WalletProvider';
import { USDC_ADDRESS } from '../lib/send';
import { colors, elevation, radius, spacing } from '../theme';

type DepositPhase = 'ready' | 'waiting' | 'confirming' | 'confirmed' | 'offline';

const POLL_INTERVAL_MS = 5000;

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatUsdc(amountAtomic: bigint): string {
  const whole = amountAtomic / BigInt(1_000_000);
  const fraction = (amountAtomic % BigInt(1_000_000)).toString().padStart(6, '0').slice(0, 2);
  return `${whole}.${fraction} USDC`;
}

function AddressCard({ address }: { address: string }) {
  return (
    <GlassCard accessibilityLabel={`Arc deposit address ${address}`} style={styles.addressCard}>
      <View style={styles.qrFrame}>
        <QRCode
          backgroundColor="transparent"
          color={colors.textPrimary}
          size={108}
          value={address}
        />
      </View>
      <AppText variant="section">{shortenAddress(address)}</AppText>
      <AppText tone="secondary" variant="caption">Arc Testnet · USDC</AppText>
      <AppText style={styles.centerText} tone="secondary" variant="caption">
        This QR contains your wallet address only.
      </AppText>
    </GlassCard>
  );
}

function SafetyCard() {
  return (
    <GlassCard style={styles.infoCard}>
      <View style={styles.infoIcon}>
        <IconGlyph color={colors.infoText} name="alert" size={22} />
      </View>
      <View style={styles.flexCopy}>
        <AppText>Send only USDC on Arc Testnet</AppText>
        <AppText tone="secondary" variant="caption">
          Other tokens or networks may not appear in your balance.
        </AppText>
      </View>
    </GlassCard>
  );
}

export default function DepositUsdcScreen() {
  const router = useRouter();
  const wallet = useWallet();
  const address = wallet.mscaAddress as Address | null;
  const [phase, setPhase] = useState<DepositPhase>('ready');
  const [copied, setCopied] = useState(false);
  const [depositAmount, setDepositAmount] = useState<bigint | null>(null);
  const [depositTxHash, setDepositTxHash] = useState<Hex | null>(null);
  const startBlockRef = useRef<bigint | null>(null);
  const checkingRef = useRef(false);

  const checkForDeposit = useCallback(async () => {
    if (!address || !USDC_ADDRESS || checkingRef.current || phase === 'confirmed') return;
    checkingRef.current = true;
    try {
      const client = getArcReadClient();
      const latestBlock = await client.getBlockNumber();
      if (startBlockRef.current === null) {
        startBlockRef.current = latestBlock;
        setPhase((current) => current === 'offline' ? 'waiting' : current);
        return;
      }

      const events = await client.getContractEvents({
        address: USDC_ADDRESS,
        abi: erc20Abi,
        eventName: 'Transfer',
        args: { to: address },
        fromBlock: startBlockRef.current + BigInt(1),
        toBlock: latestBlock,
      });
      const incoming = events.find((event) =>
        event.blockNumber !== null
        && event.transactionHash !== null
        && typeof event.args.value === 'bigint'
        && event.args.value > BigInt(0));

      if (!incoming || incoming.blockNumber === null || incoming.transactionHash === null) {
        setPhase((current) => current === 'offline' ? 'waiting' : current);
        return;
      }

      setDepositAmount(incoming.args.value ?? null);
      setDepositTxHash(incoming.transactionHash);
      setPhase('confirming');

      const finalizedBlock = await client.getBlock({ blockTag: 'finalized' });
      if (finalizedBlock.number < incoming.blockNumber) return;

      await wallet.refreshBalance();
      setPhase('confirmed');
    } catch {
      setPhase('offline');
    } finally {
      checkingRef.current = false;
    }
  }, [address, phase, wallet]);

  useEffect(() => {
    if (!address || phase === 'confirmed' || phase === 'offline') return;
    void checkForDeposit();
    const interval = setInterval(() => void checkForDeposit(), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [address, checkForDeposit, phase]);

  function copyAddress() {
    if (!address) return;
    Clipboard.setString(address);
    setCopied(true);
    setPhase('waiting');
  }

  async function shareAddress() {
    if (!address) return;
    await Share.share({
      message: `Deposit USDC on Arc Testnet to ${address}. Send only USDC on the Arc network.`,
    });
    setPhase('waiting');
  }

  if (!address || !USDC_ADDRESS) {
    return (
      <AppScreen testID="deposit-usdc-unavailable">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
          title="Deposit USDC"
        />
        <InlineAlert
          message={!address
            ? 'Your canonical smart account is not ready yet.'
            : 'Arc Testnet USDC is not configured for this build.'}
          title="Deposit unavailable"
          tone="warning"
        />
        <View style={styles.flexSpacer} />
        <Button label="Go back" onPress={() => router.back()} />
      </AppScreen>
    );
  }

  if (phase === 'offline') {
    return (
      <AppScreen testID="deposit-usdc-offline">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
          title="Deposit USDC"
        />
        <InlineAlert
          message="You’re offline. No deposit action will be repeated."
          tone="neutral"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Connection paused</AppText>
          <AppText variant="display">You’re offline</AppText>
          <AppText tone="secondary">
            If you already sent USDC, we’ll check Arc before updating your balance.
          </AppText>
        </View>
        <GlassCard>
          <StatusPill label="Address saved" tone="info" />
          <StatusPill label="No transfer created by VeyaPay" tone="success" />
          <StatusPill label="Waiting to check Arc" tone="warning" />
        </GlassCard>
        <SafetyCard />
        <View style={styles.flexSpacer} />
        <Button
          icon="refresh"
          label="Try again"
          onPress={() => {
            setPhase('waiting');
            void checkForDeposit();
          }}
        />
      </AppScreen>
    );
  }

  if (phase === 'confirmed') {
    return (
      <AppScreen testID="deposit-usdc-confirmed">
        <AppHeader
          leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
          title="Deposit USDC"
        />
        <View style={styles.hero}>
          <AppText variant="overline">Deposit confirmed</AppText>
          <AppText variant="display">USDC added</AppText>
          <AppText tone="secondary">Your destination balance is now updated.</AppText>
        </View>
        <GlassCard style={styles.addressCard}>
          <View style={[styles.qrFrame, styles.successFrame]}>
            <IconGlyph color={colors.successText} name="check" size={62} />
          </View>
          <AppText variant="section">{depositAmount === null ? 'USDC received' : formatUsdc(depositAmount)}</AppText>
          <AppText tone="secondary" variant="caption">Confirmed on Arc Testnet</AppText>
        </GlassCard>
        <GlassCard style={styles.infoCard}>
          <View style={styles.infoIcon}><IconGlyph name="wallet" size={22} /></View>
          <View style={styles.flexCopy}>
            <AppText>Deposited to your wallet</AppText>
            <AppText tone="secondary" variant="caption">
              Arc Testnet · {shortenAddress(address)}
            </AppText>
          </View>
        </GlassCard>
        <View style={styles.flexSpacer} />
        <Button label="Done" onPress={() => router.replace('/')} />
        {depositTxHash ? (
          <Button
            label="View on explorer"
            onPress={() => void Linking.openURL(ARCSCAN_TX_URL(depositTxHash))}
            variant="secondary"
          />
        ) : null}
      </AppScreen>
    );
  }

  return (
    <AppScreen testID={`deposit-usdc-${phase}`}>
      <AppHeader
        leading={<IconButton icon="back" label="Back" onPress={() => router.back()} />}
        title="Deposit USDC"
      />
      <View style={styles.hero}>
        <AppText variant="overline">
          {phase === 'confirming'
            ? 'Confirming on Arc'
            : phase === 'waiting'
              ? 'Waiting for transfer'
              : 'Your Arc address'}
        </AppText>
        <AppText variant="display">
          {phase === 'confirming'
            ? 'Deposit detected'
            : phase === 'waiting'
              ? 'Ready when you are'
              : 'Deposit USDC'}
        </AppText>
        <AppText tone="secondary">
          {phase === 'confirming'
            ? 'USDC arrived onchain. Your balance updates after finality.'
            : phase === 'waiting'
              ? 'Send USDC to this address, then return here.'
              : 'Use this address from another wallet or exchange.'}
        </AppText>
      </View>

      <AddressCard address={address} />
      <SafetyCard />

      {phase === 'confirming' ? (
        <View accessibilityLiveRegion="polite" style={styles.processing}>
          <ActivityIndicator color={colors.actionPrimary} />
          <View style={styles.flexCopy}>
            <AppText>Confirming on Arc Testnet</AppText>
            <AppText tone="secondary" variant="caption">
              Do not send again. VeyaPay is waiting for finalized chain state.
            </AppText>
          </View>
        </View>
      ) : (
        <>
          <Button label={copied ? 'Address copied' : 'Copy address'} onPress={copyAddress} />
          <Button label="Share address" onPress={() => void shareAddress()} variant="secondary" />
        </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  flexCopy: { flex: 1, minWidth: 0, gap: spacing[4] },
  flexSpacer: { flex: 1, minHeight: spacing[24] },
  hero: { gap: spacing[12] },
  centerText: { textAlign: 'center' },
  addressCard: { padding: spacing[20], alignItems: 'center' },
  qrFrame: {
    width: 132,
    height: 132,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.actionSoft,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.card,
  },
  successFrame: { backgroundColor: colors.successTint },
  infoCard: { flexDirection: 'row', alignItems: 'center' },
  infoIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.control,
    backgroundColor: colors.infoTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  processing: {
    minHeight: 76,
    padding: spacing[16],
    borderRadius: radius.card,
    backgroundColor: colors.surfaceCard,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[12],
  },
});
