
import { Prisma, type AuthProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export interface ProvisionInput {
  provider: AuthProvider;
  dynamicSubject: string;
  canonicalEoa: string;
  mscaAddress: string;
  externalAddress?: string;
  displayName?: string;
}

export interface ProvisionResult {
  user: {
    id: string;
    username: string | null;
    displayName: string;
    smartAccountAddress: string;
  };
  created: boolean;
}

export class OwnerMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnerMismatchError";
  }
}

export class AddressConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddressConflictError";
  }
}

const ADDRESS_REGEX = /^0x[a-f0-9]{40}$/;

function p2002TargetIncludes(
  err: Prisma.PrismaClientKnownRequestError,
  field: string,
): boolean {
  const target = err.meta?.target;
  if (Array.isArray(target)) return target.includes(field);
  if (typeof target === "string") return target.includes(field);
  return false;
}

function assertLowerAddress(label: string, value: string): void {
  if (!ADDRESS_REGEX.test(value)) {
    throw new Error(
      `${label} must be a valid lowercase EVM address (0x + 40 hex characters). The caller must canonicalize it first.`,
    );
  }
}

interface RestoredUser {
  user: ProvisionResult["user"];
  canonicalEoa: string | null;
  mscaAddress: string | null;
}

async function restoreBySubject(subject: string): Promise<RestoredUser | null> {
  const identity = await prisma.authIdentity.findFirst({
    where: { subject, canLogin: true, revokedAt: null },
    select: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          smartAccountAddress: true,
          wallets: {
            where: { revokedAt: null },
            select: { address: true, isCanonicalSigner: true, isPrimaryReceive: true },
          },
        },
      },
    },
  });
  if (!identity) return null;
  const { wallets, ...user } = identity.user;
  return {
    user,
    canonicalEoa: wallets.find((w) => w.isCanonicalSigner)?.address ?? null,
    mscaAddress: wallets.find((w) => w.isPrimaryReceive)?.address ?? null,
  };
}

function assertOwnerMatches(
  restored: RestoredUser,
  provenEoa: string,
  provenMsca: string,
): void {
  if (restored.canonicalEoa !== null && restored.canonicalEoa !== provenEoa) {
    throw new OwnerMismatchError(
      "The newly verified canonical EOA differs from the stored signer — changing signers requires a dedicated migration flow.",
    );
  }
  if (restored.mscaAddress !== null && restored.mscaAddress !== provenMsca) {
    throw new OwnerMismatchError(
      "The newly verified smart account differs from the stored primary receive address — it cannot be changed silently.",
    );
  }
}

export async function provisionDynamicUser(
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const subject = input.dynamicSubject.trim();
  if (subject === "") throw new Error("dynamicSubject is empty — provisioning cannot continue.");
  const canonicalEoa = input.canonicalEoa.toLowerCase();
  const mscaAddress = input.mscaAddress.toLowerCase();
  assertLowerAddress("canonicalEoa", canonicalEoa);
  assertLowerAddress("mscaAddress", mscaAddress);
  if (canonicalEoa === mscaAddress) {
    throw new Error("canonicalEoa and mscaAddress must differ (signer != smart account).");
  }

  let externalAddress: string | null = null;
  if (input.provider === "external_wallet") {
    if (!input.externalAddress) {
      throw new Error("The external_wallet provider requires externalAddress (linked credential).");
    }
    externalAddress = input.externalAddress.toLowerCase();
    assertLowerAddress("externalAddress", externalAddress);
    if (externalAddress === canonicalEoa || externalAddress === mscaAddress) {
      throw new Error("externalAddress must differ from the canonical EOA and MSCA.");
    }
  }

  const displayName =
    input.displayName?.trim() || `User ${mscaAddress.slice(0, 6)}`;

  const existing = await restoreBySubject(subject);
  if (existing) {
    assertOwnerMatches(existing, canonicalEoa, mscaAddress);
    return { user: existing.user, created: false };
  }

  try {
    const createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { displayName, smartAccountAddress: mscaAddress, dynamicUserId: subject },
        select: {
          id: true,
          username: true,
          displayName: true,
          smartAccountAddress: true,
        },
      });

      await tx.authIdentity.create({
        data: {
          userId: user.id,
          provider: input.provider,
          subject,
          canLogin: true,
          verifiedAt: new Date(),
        },
      });

      const eoaWallet = await tx.wallet.create({
        data: {
          userId: user.id,
          kind: "dynamic_eoa",
          address: canonicalEoa,
          isCanonicalSigner: true,
          verifiedAt: new Date(),
        },
        select: { id: true },
      });

      await tx.wallet.create({
        data: {
          userId: user.id,
          kind: "circle_msca",
          address: mscaAddress,
          signerWalletId: eoaWallet.id,
          isPrimaryReceive: true,
          verifiedAt: new Date(),
        },
      });

      if (externalAddress) {
        await tx.wallet.create({
          data: {
            userId: user.id,
            kind: "external_eoa",
            address: externalAddress,
            verifiedAt: new Date(),
          },
        });
      }

      return user;
    });
    return { user: createdUser, created: true };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const raced = await restoreBySubject(subject);
      if (raced) {
        assertOwnerMatches(raced, canonicalEoa, mscaAddress);
        return { user: raced.user, created: false };
      }
      if (p2002TargetIncludes(err, "dynamicUserId")) {
        throw new OwnerMismatchError(
          "This Dynamic account exists, but its sign-in method is disabled.",
        );
      }
      throw new AddressConflictError(
        "This wallet address is linked to another user and cannot be cross-linked (anti-takeover).",
      );
    }
    throw err;
  }
}
