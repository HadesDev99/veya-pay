
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const APP_ID_REGEX = /^[A-Z0-9]{10}\.[A-Za-z0-9][A-Za-z0-9.-]*$/;

export async function GET() {
  const appIDs = (process.env.APPLE_APP_ID ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => APP_ID_REGEX.test(value));
  if (appIDs.length === 0) {
    return NextResponse.json(
      { error: "apple-app-site-association is not configured" },
      { status: 404 },
    );
  }
  return NextResponse.json(
    {
      applinks: {
        details: [
          {
            appIDs,
            components: [
              { "/": "/claim/*", comment: "claim escrow from email link" },
              { "/": "/onboarding*", comment: "email verification at onboarding" },
              { "/": "/send*", comment: "payment request link" },
            ],
          },
        ],
      },
    },
    {
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=300",
      },
    },
  );
}
