const BREVO_API = "https://api.brevo.com/v3/smtp/email";

interface EmailOptions {
  to: string;
  toName?: string;
  subject: string;
  html: string;
}

export async function sendEmail(opts: EmailOptions): Promise<void> {
  const key = process.env.BREVO_API_KEY;
  if (!key) return;

  try {
    await fetch(BREVO_API, {
      method: "POST",
      headers: { "api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { name: "Prolifier", email: "noreply@prolifier.com" },
        to: [{ email: opts.to, name: opts.toName ?? opts.to }],
        subject: opts.subject,
        htmlContent: opts.html,
      }),
    });
  } catch (err) {
    console.warn("[email] Failed to send:", err);
  }
}

function baseTemplate(body: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f0f0f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0f0f0f;padding:40px 20px">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#1a1a1a;border-radius:16px;overflow:hidden;border:1px solid #2a2a2a">
        <tr>
          <td style="padding:28px 32px;border-bottom:1px solid #2a2a2a">
            <span style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:-0.5px">Prolifier</span>
          </td>
        </tr>
        <tr>
          <td style="padding:32px">
            ${body}
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px;border-top:1px solid #2a2a2a;text-align:center">
            <p style="margin:0;font-size:12px;color:#555">
              <a href="https://prolifier.com/settings" style="color:#888;text-decoration:underline">Manage notifications</a>
              &nbsp;·&nbsp;
              <a href="https://prolifier.com" style="color:#888;text-decoration:underline">prolifier.com</a>
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function buildNotificationEmail(text: string, actionUrl?: string): string {
  const cta = actionUrl
    ? `<a href="https://prolifier.com${actionUrl}" style="display:inline-block;margin-top:24px;padding:12px 24px;background:#7c3aed;color:#fff;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600">View on Prolifier</a>`
    : "";

  return baseTemplate(`
    <p style="margin:0 0 8px;font-size:16px;font-weight:600;color:#ffffff">New notification</p>
    <p style="margin:0;font-size:15px;color:#aaaaaa;line-height:1.6">${text}</p>
    ${cta}
  `);
}
