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
    const res = await fetch(BREVO_API, {
      method: "POST",
      headers: { "api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { name: "Prolifier", email: process.env.BREVO_SENDER_EMAIL ?? "prolifier@prolifier.com" },
        to: [{ email: opts.to, name: opts.toName ?? opts.to }],
        subject: opts.subject,
        htmlContent: opts.html,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.warn(`[email] Brevo error ${res.status}:`, body);
    } else {
      console.log("[email] Sent to", opts.to);
    }
  } catch (err) {
    console.warn("[email] Failed to send:", err);
  }
}

function baseTemplate(body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#f4f4f5;padding:40px 16px">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:480px">

        <!-- Logo -->
        <tr>
          <td style="padding-bottom:20px;text-align:left">
            <span style="font-size:18px;font-weight:700;color:#18181b;letter-spacing:-0.5px">Prolifier</span>
          </td>
        </tr>

        <!-- Card -->
        <tr>
          <td style="background-color:#ffffff;border-radius:12px;border:1px solid #e4e4e7;overflow:hidden">
            <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
              <tr>
                <td style="background-color:#7c3aed;height:4px;font-size:0;line-height:0">&nbsp;</td>
              </tr>
              <tr>
                <td style="padding:32px">
                  ${body}
                </td>
              </tr>
              <tr>
                <td style="padding:16px 32px;border-top:1px solid #f4f4f5">
                  <p style="margin:0;font-size:12px;color:#a1a1aa;text-align:center">
                    <a href="https://prolifier.com/settings" style="color:#7c3aed;text-decoration:none">Manage notifications</a>
                    &nbsp;·&nbsp;
                    <a href="https://prolifier.com" style="color:#7c3aed;text-decoration:none">prolifier.com</a>
                  </p>
                </td>
              </tr>
            </table>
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
    ? `<p style="margin:24px 0 0"><a href="https://prolifier.com${actionUrl}" style="display:inline-block;padding:10px 20px;background-color:#7c3aed;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px">View on Prolifier</a></p>`
    : "";

  return baseTemplate(`
    <p style="margin:0 0 4px;font-size:13px;color:#7c3aed;font-weight:600">Prolifier Notification</p>
    <p style="margin:0 0 12px;font-size:20px;font-weight:700;color:#18181b;line-height:1.3">${text}</p>
    <p style="margin:0;font-size:14px;color:#71717a;line-height:1.6">Log in to Prolifier to see more details and respond.</p>
    ${cta}
  `);
}
