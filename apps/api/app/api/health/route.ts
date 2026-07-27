import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, service: "veyapay-api" });
  } catch {
    return NextResponse.json(
      { ok: false, service: "veyapay-api", error: "database_unavailable" },
      { status: 503 },
    );
  }
}
