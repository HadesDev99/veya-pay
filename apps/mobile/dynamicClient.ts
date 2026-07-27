
import { createClient } from '@dynamic-labs/client';
import { ReactNativeExtension } from '@dynamic-labs/react-native-extension';
import { ViemExtension } from '@dynamic-labs/viem-extension';
import { arcTestnet } from 'viem/chains';

export const DYNAMIC_ENVIRONMENT_ID = process.env.EXPO_PUBLIC_DYNAMIC_ENVIRONMENT_ID ?? '';
export const APP_ORIGIN = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

const arcTestnetEvmNetwork = {
  chainId: arcTestnet.id,
  networkId: arcTestnet.id,
  name: arcTestnet.name,
  nativeCurrency: {
    name: arcTestnet.nativeCurrency.name,
    symbol: arcTestnet.nativeCurrency.symbol,
    decimals: arcTestnet.nativeCurrency.decimals,
  },
  rpcUrls: [...arcTestnet.rpcUrls.default.http],
  blockExplorerUrls: [arcTestnet.blockExplorers.default.url],
  iconUrls: [
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%232775CA'/%3E%3C/svg%3E",
  ],
};

export const dynamicClient = createClient({
  environmentId: DYNAMIC_ENVIRONMENT_ID,
  appName: 'VeyaPay',
  evmNetworks: [arcTestnetEvmNetwork],
})
  .extend(ReactNativeExtension({ appOrigin: APP_ORIGIN }))
  .extend(ViemExtension());
