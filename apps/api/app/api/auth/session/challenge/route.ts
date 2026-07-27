import { NextRequest, NextResponse } from "next/server";
import { createAuthChallenge } from "@/lib/session";


const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const address = typeof body?.address === "string" ? body.address : null;

    if (!address || !ADDRESS_REGEX.test(address)) {
      return NextResponse.json(
        { error: "Invalid smart account address." },
        { status: 400 },
      );
    }

    const { challenge, message } = await createAuthChallenge(address);

    return NextResponse.json({ challenge, message });
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Could not create the sign-in challenge.";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
