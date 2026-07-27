// Server-only. Gửi email mời nhận tiền qua Resend REST API trực tiếp (fetch),
// KHÔNG thêm SDK `resend` mới (CLAUDE.md "KHÔNG thêm thư viện mới khi chưa
// hỏi"). KHÔNG BAO GIỜ console.log địa chỉ `to` — vi phạm bất biến PII
// (SPEC.md §5: "Phone/email... không được xuất hiện... trong... client-visible
// logs"), và log ở server cũng tránh vì log có thể bị export/chia sẻ.

const RESEND_API_URL = "https://api.resend.com/emails";

/** '25000000' (atomic, 6 decimals) -> '25.00'. BigInt only, không dùng float
 * (CLAUDE.md convention). */
function formatUsdcAmount(amountAtomic: string): string {
  const atomic = BigInt(amountAtomic);
  const whole = atomic / BigInt(1_000_000);
  const frac = (atomic % BigInt(1_000_000)).toString().padStart(6, "0").slice(0, 2);
  return `${whole.toString()}.${frac}`;
}

/** Gửi 1 email qua Resend. `to` chỉ đi vào body request, không bao giờ vào log
 * (kể cả nhánh lỗi) — xem note đầu file. */
async function sendEmail(params: { to: string; subject: string; html: string }): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error(
      "Thiếu RESEND_API_KEY hoặc RESEND_FROM_EMAIL trong env — xem apps/api/.env.example.",
    );
  }

  let response: Response;
  try {
    response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: params.to,
        subject: params.subject,
        html: params.html,
      }),
    });
  } catch {
    throw new Error("Không kết nối được dịch vụ gửi email, thử lại sau.");
  }

  if (!response.ok) {
    // Chỉ log status code, không log params.to.
    console.error("Resend gửi email thất bại, status:", response.status);
    throw new Error("Không gửi được email, thử lại sau.");
  }
}

/** Escape HTML để chèn text tự do (vd note của người/agent gửi) vào email an
 * toàn — chặn injection thẻ/HTML vào nội dung mail. */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendClaimInvitationEmail(params: {
  to: string;
  amountAtomic: string;
  /** Link mở app mobile: https universal link (hosted, MB8) hoặc scheme
   * veyapay://claim/<id>?token=... (dev local) — xem lib/appLink.ts. */
  appDeepLink: string;
  /** Lời nhắn tuỳ chọn từ người gửi (Agent API). Chèn vào email đã escape,
   * KHÔNG bao giờ lên onchain/calldata. */
  note?: string | null;
}): Promise<void> {
  const amount = formatUsdcAmount(params.amountAtomic);
  const subject = `Bạn nhận được ${amount} USDC qua VeyaPay`;
  const noteBlock =
    params.note && params.note.trim().length > 0
      ? `<blockquote style="margin:16px 0;padding:10px 14px;border-left:3px solid #111;
           background:#f6f6f6;color:#333;font-style:italic;">${escapeHtml(params.note.trim())}</blockquote>`
      : "";
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Bạn có ${amount} USDC đang chờ nhận</h2>
      <p>Ai đó vừa gửi ${amount} USDC cho bạn qua VeyaPay. Mở app để xác thực
      email và nhận tiền vào ví do bạn kiểm soát.</p>
      ${noteBlock}
      <p>
        <a href="${params.appDeepLink}"
           style="display:inline-block;padding:12px 20px;background:#111;color:#fff;
           text-decoration:none;border-radius:6px;">
          Mở VeyaPay để nhận ${amount} USDC
        </a>
      </p>
      <p style="color:#666;font-size:13px;">Link này chỉ dùng được 1 lần và sẽ hết hạn.
      Nếu bạn không mong đợi email này, có thể bỏ qua.</p>
    </div>
  `.trim();

  await sendEmail({ to: params.to, subject, html });
}

/** M6 onboarding: xác nhận người dùng thật sự sở hữu hộp thư trước khi tạo
 * Alias verified. Link chỉ chứa aliasId + token HMAC, không chứa email. */
export async function sendEmailVerificationEmail(params: {
  to: string;
  verifyLink: string;
}): Promise<void> {
  const subject = "Xác thực email cho VeyaPay";
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Xác thực email của bạn</h2>
      <p>Mở app bằng nút bên dưới để xác thực email này cho tài khoản VeyaPay.
      Sau khi xác thực, người khác có thể gửi USDC cho bạn bằng chính email
      này.</p>
      <p>
        <a href="${params.verifyLink}"
           style="display:inline-block;padding:12px 20px;background:#111;color:#fff;
           text-decoration:none;border-radius:6px;">
          Xác thực email
        </a>
      </p>
      <p style="color:#666;font-size:13px;">Link hết hạn sau 30 phút. Nếu bạn
      không yêu cầu xác thực này, có thể bỏ qua email.</p>
    </div>
  `.trim();

  await sendEmail({ to: params.to, subject, html });
}
