import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { CLAIM_TTL_HOURS, decryptAlias, redact } from "@/lib/claims";
import { shortenAddress } from "@/lib/address";

export const dynamic = "force-dynamic";

// MB5 (mobile) — endpoint MỚI, chưa tồn tại trước đó: mobile Activity flow
// là server component tự query Prisma trực tiếp lúc render HTML, không có
// route REST nào đứng giữa. Mobile cần JSON nên route này PORT lại đúng logic
// đã chạy ổn ở page.tsx đó (gộp ClaimPayment + DirectTransfer gửi/nhận của
// user hiện tại) sang response JSON, gộp sẵn + sort mới nhất trước — mobile
// client chỉ cần render, không cần tự merge/sort lại.
//
// BẤT BIẾN PII (CLAUDE.md, SPEC.md §5): KHÔNG BAO GIỜ trả encryptedAlias/
// aliasBlindIndex/email thô. displayAlias của claim luôn đã redact
// ('a***@domain.com', giống GET /api/claims/[id]); của direct transfer là
// '@username' (đã là dữ liệu public sẵn trong schema, xem comment model
// DirectTransfer prisma/schema.prisma) hoặc địa chỉ rút gọn khi không xác định
// được username — không nhánh nào lộ email/phone.
//
// Auth: đọc session cookie trực tiếp từ request (KHÔNG dùng lib/currentUser.ts
// — file đó gọi cookies() từ next/headers, quy ước hiện tại của mọi route
// handler trong repo là tự đọc request.cookies, xem comment đầu currentUser.ts
// + apps/api/app/api/claims/prepare/route.ts).

interface ActivityTxLink {
  label: string;
  hash: string;
}

type ActivityKind = "claim_sent" | "claim_received" | "transfer_sent" | "transfer_received";

interface ActivityItem {
  /** ClaimPayment.id hoặc DirectTransfer.id thật (cuid) — client dùng để gọi
   * POST /api/claims/:id/refund khi canRefund=true. Ghép `${kind}-${id}` làm
   * key danh sách phía client, KHÔNG dùng id trần (2 kind khác bảng có thể
   * trùng định dạng cuid). */
  id: string;
  kind: ActivityKind;
  amountAtomic: string;
  /** ISO 8601. Claim: xấp xỉ (expiresAt trừ CLAIM_TTL_HOURS) vì ClaimPayment
   * không có cột createdAt (schema chốt, KHÔNG đổi ở task này — xem
   * claimCreatedProxyIso bên dưới, cùng công thức mobile Activity flow
   * dùng). Transfer: chính xác (DirectTransfer.createdAt có sẵn). */
  createdAt: string;
  /** Claim: alias đã redact. Transfer: '@username' hoặc địa chỉ rút gọn. */
  displayAlias: string | null;
  counterpartyAddress: string | null;
  chainClaimId: string | null;
  status: "awaiting_deposit" | "pending" | "claimed" | "expired" | "refunded" | null;
  expiresAt: string | null;
  depositTxHash: string | null;
  settlementTxHash: string | null;
  refundTxHash: string | null;
  txHash: string | null;
  txs: ActivityTxLink[];
  /** true chỉ khi kind === 'claim_sent' && status === 'pending' — server
   * KHÔNG tự chuyển status sang 'expired' (chưa có cron, SPEC.md M5 "trigger
   * tay được, chưa cần automation"), nên client tự tính hết hạn qua
   * expiresAt (cùng công thức isClaimExpired của apps/mobile/lib/claim.ts) trước
   * khi hiện nút hoàn tiền. */
  canRefund: boolean;
}

function claimCreatedProxyIso(expiresAt: Date): string {
  return new Date(expiresAt.getTime() - CLAIM_TTL_HOURS * 60 * 60 * 1000).toISOString();
}

async function redactedAliasOf(encryptedAlias: string): Promise<string> {
  try {
    return redact(await decryptAlias(encryptedAlias));
  } catch {
    // Không để lộ chi tiết giải mã thất bại — giữ giá trị đã redact sẵn.
    return "***";
  }
}

export async function GET(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(sessionToken);
    if (!session) {
      return NextResponse.json(
        { error: "Cần đăng nhập để xem lịch sử giao dịch." },
        { status: 401 },
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        wallets: {
          where: { isPrimaryReceive: true, revokedAt: null },
          select: { address: true },
          take: 1,
        },
      },
    });
    if (!user) {
      return NextResponse.json({ error: "Không tìm thấy tài khoản, đăng nhập lại." }, { status: 401 });
    }
    // Cùng nguồn địa chỉ apps/api/lib/currentUser.ts getCurrentUser() dùng: ưu tiên
    // Wallet(primary receive) đang active (F4 có thể đổi sang ví ngoài), fallback
    // session.smartAccountAddress (== cột User.smartAccountAddress lúc provision,
    // xem apps/api/lib/dynamicProvision.ts) cho user chưa từng đổi.
    const me = (user.wallets[0]?.address ?? session.smartAccountAddress).toLowerCase();

    const [sentTransfers, recvTransfers, sentClaims, recvClaimsRaw] = await Promise.all([
      prisma.directTransfer.findMany({
        where: { senderUserId: session.userId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.directTransfer.findMany({
        where: { recipientUserId: session.userId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.claimPayment.findMany({
        where: { senderAddress: { equals: me, mode: "insensitive" } },
      }),
      prisma.claimPayment.findMany({
        where: { recipientAddress: { equals: me, mode: "insensitive" } },
      }),
    ]);

    // Claim tự gửi tự nhận (gửi tới email của chính mình) chỉ hiện 1 dòng ở
    // phía "đã gửi" — khớp hành vi mobile Activity flow.
    const sentClaimIds = new Set(sentClaims.map((c) => c.id));
    const recvClaims = recvClaimsRaw.filter((c) => !sentClaimIds.has(c.id));

    // Map senderUserId -> @username cho direct transfer TÔI NHẬN (DirectTransfer
    // không có relation, tra riêng — giống mobile Activity flow).
    const senderIds = Array.from(new Set(recvTransfers.map((t) => t.senderUserId)));
    const senders = senderIds.length
      ? await prisma.user.findMany({
          where: { id: { in: senderIds } },
          select: { id: true, username: true },
        })
      : [];
    const senderUsername = new Map(senders.map((u) => [u.id, u.username]));

    const redactedById = new Map(
      await Promise.all(
        [...sentClaims, ...recvClaims].map(
          async (c) => [c.id, await redactedAliasOf(c.encryptedAlias)] as const,
        ),
      ),
    );

    const items: ActivityItem[] = [];

    for (const c of sentClaims) {
      const isRefund = c.status === "refunded";
      const txs: ActivityTxLink[] = [];
      if (c.depositTxHash) txs.push({ label: "Nạp escrow", hash: c.depositTxHash });
      if (c.settlementTxHash) {
        txs.push({ label: isRefund ? "Hoàn về ví" : "Người nhận rút", hash: c.settlementTxHash });
      }
      items.push({
        id: c.id,
        kind: "claim_sent",
        amountAtomic: c.amountAtomic,
        createdAt: claimCreatedProxyIso(c.expiresAt),
        displayAlias: redactedById.get(c.id) ?? "***",
        counterpartyAddress: c.recipientAddress,
        chainClaimId: c.chainClaimId,
        status: c.status,
        expiresAt: c.expiresAt.toISOString(),
        depositTxHash: c.depositTxHash,
        // settlementTxHash/refundTxHash dùng CHUNG 1 cột DB (ClaimPayment.settlementTxHash),
        // phân biệt bằng status — tách thành 2 field response riêng cho client
        // khỏi phải tự suy luận lại coupling này (xem mobile Activity flow
        // dùng `isRefund` để chọn nhãn hiển thị cho đúng 1 cột đó).
        settlementTxHash: isRefund ? null : c.settlementTxHash,
        refundTxHash: isRefund ? c.settlementTxHash : null,
        txHash: null,
        txs,
        canRefund: c.status === "pending",
      });
    }

    for (const c of recvClaims) {
      const txs: ActivityTxLink[] = [];
      if (c.settlementTxHash) txs.push({ label: "Nhận vào ví", hash: c.settlementTxHash });
      if (c.depositTxHash) txs.push({ label: "Escrow", hash: c.depositTxHash });
      items.push({
        id: c.id,
        kind: "claim_received",
        amountAtomic: c.amountAtomic,
        createdAt: claimCreatedProxyIso(c.expiresAt),
        displayAlias: redactedById.get(c.id) ?? "***",
        // Không trả địa chỉ người gửi ở nhánh nhận (web cũng không hiện) — chỉ
        // alias đã redact là đủ ngữ cảnh, tránh lộ thêm dữ liệu không cần thiết.
        counterpartyAddress: null,
        chainClaimId: c.chainClaimId,
        status: c.status,
        expiresAt: c.expiresAt.toISOString(),
        depositTxHash: c.depositTxHash,
        settlementTxHash: c.settlementTxHash,
        refundTxHash: null,
        txHash: null,
        txs,
        canRefund: false,
      });
    }

    for (const t of sentTransfers) {
      items.push({
        id: t.id,
        kind: "transfer_sent",
        amountAtomic: t.amountAtomic,
        createdAt: t.createdAt.toISOString(),
        displayAlias: t.displayAlias,
        counterpartyAddress: t.recipientAddress,
        chainClaimId: null,
        status: null,
        expiresAt: null,
        depositTxHash: null,
        settlementTxHash: null,
        refundTxHash: null,
        txHash: t.txHash,
        txs: [{ label: "Chuyển USDC", hash: t.txHash }],
        canRefund: false,
      });
    }

    for (const t of recvTransfers) {
      const uname = senderUsername.get(t.senderUserId);
      items.push({
        id: t.id,
        kind: "transfer_received",
        amountAtomic: t.amountAtomic,
        createdAt: t.createdAt.toISOString(),
        displayAlias: uname ? `@${uname}` : shortenAddress(t.senderAddress),
        counterpartyAddress: t.senderAddress,
        chainClaimId: null,
        status: null,
        expiresAt: null,
        depositTxHash: null,
        settlementTxHash: null,
        refundTxHash: null,
        txHash: t.txHash,
        txs: [{ label: "Nhận USDC", hash: t.txHash }],
        canRefund: false,
      });
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return NextResponse.json({ items });
  } catch (err) {
    console.error("GET /api/activity failed:", err instanceof Error ? err.message : "unknown error");
    return NextResponse.json({ error: "Không tải được lịch sử giao dịch, thử lại." }, { status: 500 });
  }
}
