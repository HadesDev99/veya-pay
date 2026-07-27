
import type { AuthProvider } from "@prisma/client";
import type { DynamicVerifiedCredential } from "@/lib/dynamicJwt";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

function normalizeEvm(address: string | null): string | null {
  if (!address || !ADDRESS_REGEX.test(address)) return null;
  return address.toLowerCase();
}

export function pickCanonicalEoa(
  credentials: DynamicVerifiedCredential[],
): string | null {
  for (const c of credentials) {
    if (c.embeddedWalletId) {
      const addr = normalizeEvm(c.address);
      if (addr) return addr;
    }
  }
  for (const c of credentials) {
    if (isEmbeddedWallet(c)) {
      const addr = normalizeEvm(c.address);
      if (addr) return addr;
    }
  }
  return null;
}

function isEmbeddedWallet(c: DynamicVerifiedCredential): boolean {
  return Boolean(c.embeddedWalletId) || c.walletProvider === "embeddedWallet";
}

export function pickExternalAddress(
  credentials: DynamicVerifiedCredential[],
): string | null {
  for (const c of credentials) {
    if (!isEmbeddedWallet(c)) {
      const addr = normalizeEvm(c.address);
      if (addr) return addr;
    }
  }
  return null;
}


export function deriveProvenProviders(
  credentials: DynamicVerifiedCredential[],
): Set<AuthProvider> {
  const proven = new Set<AuthProvider>();
  for (const c of credentials) {
    const format = c.format;
    if (format === "oauth" && c.oauthProvider === "google") {
      proven.add("google");
    } else if (format === "email") {
      proven.add("email_otp");
    } else if (
      (format === "blockchain" || format === null) &&
      !isEmbeddedWallet(c) &&
      normalizeEvm(c.address) !== null
    ) {
      proven.add("external_wallet");
    }
  }
  return proven;
}

export function resolveProvenProvider(
  hint: AuthProvider | null,
  proven: Set<AuthProvider>,
): AuthProvider | null {
  if (hint !== null) {
    return proven.has(hint) ? hint : null;
  }
  if (proven.size === 1) {
    return proven.values().next().value ?? null;
  }
  return null;
}
