import { NextRequest, NextResponse } from "next/server";
import { verifyDynamicAccessToken, DynamicJwtError } from "@/lib/dynamicJwt";
import {
  resolveVerifiedCredentials,
  DynamicCredentialError,
} from "@/lib/dynamicUserApi";
import {
  pickCanonicalEoa,
  pickExternalAddress,
  deriveProvenProviders,
  resolveProvenProvider,
} from "@/lib/dynamicCredential";
import {
  provisionDynamicUser,
  OwnerMismatchError,
  AddressConflictError,
} from "@/lib/dynamicProvision";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
} from "@/lib/session";
import type { AuthProvider } from "@prisma/client";
import { isCircleMscaOwnedBy } from "@/lib/circleAccountAddress";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const ALLOWED_PROVIDERS: readonly AuthProvider[] = [
  "google",
  "email_otp",
  "external_wallet",
];

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const accessToken =
      typeof body?.accessToken === "string" ? body.accessToken : null;
    const mscaRaw = typeof body?.mscaAddress === "string" ? body.mscaAddress : null;
    const providerRaw = typeof body?.provider === "string" ? body.provider : null;

    if (!mscaRaw || !ADDRESS_REGEX.test(mscaRaw)) {
      return NextResponse.json(
        { error: "Invalid smart account address." },
        { status: 400 },
      );
    }
    if (providerRaw !== null && !ALLOWED_PROVIDERS.includes(providerRaw as AuthProvider)) {
      return NextResponse.json(
        { error: "Invalid provider." },
        { status: 400 },
      );
    }
    const providerHint =
      providerRaw !== null ? (providerRaw as AuthProvider) : null;
    const mscaAddress = mscaRaw.toLowerCase();

    let identity;
    try {
      identity = await verifyDynamicAccessToken(accessToken);
    } catch (err) {
      if (err instanceof DynamicJwtError) {
        const status = err.code === "config_missing" ? 500 : 401;
        return NextResponse.json(
          { error: "Dynamic authentication failed.", code: err.code },
          { status },
        );
      }
      throw err;
    }

    let credentials;
    try {
      credentials = await resolveVerifiedCredentials(identity);
    } catch (err) {
      if (err instanceof DynamicCredentialError) {
        const status =
          err.code === "config_missing" ? 500 : err.code === "api_error" ? 502 : 401;
        return NextResponse.json(
          { error: "Could not load wallet details from Dynamic.", code: err.code },
          { status },
        );
      }
      throw err;
    }

    const canonicalEoa = pickCanonicalEoa(credentials);
    if (!canonicalEoa) {
      return NextResponse.json(
        { error: "The Dynamic JWT is missing an embedded EOA (canonical signer)." },
        { status: 422 },
      );
    }
    const dynamicSubject = identity.subject;

    const proven = deriveProvenProviders(credentials);
    if (proven.size === 0) {
      return NextResponse.json(
        {
          error:
            "The Dynamic JWT does not prove a supported sign-in method.",
        },
        { status: 422 },
      );
    }
    const provider = resolveProvenProvider(providerHint, proven);
    if (!provider) {
      if (providerHint !== null) {
        return NextResponse.json(
          { error: "The sign-in method is not proven by the Dynamic JWT." },
          { status: 422 },
        );
      }
      return NextResponse.json(
        { error: "Specify the sign-in method because multiple credentials are linked." },
        { status: 400 },
      );
    }

    let externalAddress: string | undefined;
    if (provider === "external_wallet") {
      const external = pickExternalAddress(credentials);
      if (!external) {
        return NextResponse.json(
          { error: "The Dynamic JWT is missing a verified external wallet for the external_wallet provider." },
          { status: 422 },
        );
      }
      externalAddress = external;
    }

    if (!isCircleMscaOwnedBy(mscaAddress, canonicalEoa)) {
      return NextResponse.json(
        { error: "The smart account address is not owned by the signed-in wallet." },
        { status: 401 },
      );
    }

    let user;
    try {
      ({ user } = await provisionDynamicUser({
        provider,
        dynamicSubject,
        canonicalEoa,
        mscaAddress,
        externalAddress,
      }));
    } catch (err) {
      if (err instanceof OwnerMismatchError || err instanceof AddressConflictError) {
        return NextResponse.json({ error: err.message }, { status: 409 });
      }
      throw err;
    }

    const token = await createSessionToken({
      userId: user.id,
      smartAccountAddress: user.smartAccountAddress,
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        smartAccountAddress: user.smartAccountAddress,
      },
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
    return response;
  } catch (err) {
    console.error("POST /api/auth/session/dynamic failed:", err);
    return NextResponse.json(
      {
        error: "Could not create the session. Try again.",
        ...(process.env.NODE_ENV !== "production" && {
          detail: err instanceof Error ? err.message : String(err),
        }),
      },
      { status: 500 },
    );
  }
}
