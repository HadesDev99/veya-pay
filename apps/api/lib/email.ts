
const RESEND_API_URL = "https://api.resend.com/emails";

function formatUsdcAmount(amountAtomic: string): string {
  const atomic = BigInt(amountAtomic);
  const whole = atomic / BigInt(1_000_000);
  const frac = (atomic % BigInt(1_000_000)).toString().padStart(6, "0").slice(0, 2);
  return `${whole.toString()}.${frac}`;
}

async function sendEmail(params: { to: string; subject: string; html: string }): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error(
      "Missing RESEND_API_KEY or RESEND_FROM_EMAIL in the environment — see apps/api/.env.example.",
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
    throw new Error("Could not connect to the email service. Try again later.");
  }

  if (!response.ok) {
    console.error("Resend failed to send email, status:", response.status);
    throw new Error("Could not send the email. Try again later.");
  }
}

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
  appDeepLink: string;
  note?: string | null;
}): Promise<void> {
  const amount = formatUsdcAmount(params.amountAtomic);
  const subject = `You received ${amount} USDC through VeyaPay`;
  const noteBlock =
    params.note && params.note.trim().length > 0
      ? `<blockquote style="margin:16px 0;padding:10px 14px;border-left:3px solid #111;
           background:#f6f6f6;color:#333;font-style:italic;">${escapeHtml(params.note.trim())}</blockquote>`
      : "";
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>You have ${amount} USDC waiting to be claimed</h2>
      <p>Someone sent you ${amount} USDC through VeyaPay. Open the app to verify
      your email and claim the funds into your VeyaPay demo wallet on Arc Testnet.</p>
      ${noteBlock}
      <p>
        <a href="${params.appDeepLink}"
           style="display:inline-block;padding:12px 20px;background:#111;color:#fff;
           text-decoration:none;border-radius:6px;">
          Open VeyaPay to claim ${amount} USDC
        </a>
      </p>
      <p style="color:#666;font-size:13px;">This link can only be used once and will expire.
      If you were not expecting this email, you can ignore it.</p>
    </div>
  `.trim();

  await sendEmail({ to: params.to, subject, html });
}

export async function sendEmailVerificationEmail(params: {
  to: string;
  verifyLink: string;
}): Promise<void> {
  const subject = "Verify your email for VeyaPay";
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Verify your email</h2>
      <p>Use the button below to open the app and verify this email for your
      VeyaPay account. Once verified, other people can send you USDC using this
      email address.</p>
      <p>
        <a href="${params.verifyLink}"
           style="display:inline-block;padding:12px 20px;background:#111;color:#fff;
           text-decoration:none;border-radius:6px;">
          Verify email
        </a>
      </p>
      <p style="color:#666;font-size:13px;">The link expires in 30 minutes. If you
      did not request this verification, you can ignore this email.</p>
    </div>
  `.trim();

  await sendEmail({ to: params.to, subject, html });
}
