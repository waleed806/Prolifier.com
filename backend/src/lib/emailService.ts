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
<body style="margin:0;padding:0;background-color:#111815;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#111815;padding:40px 16px">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:480px">

        <tr>
          <td style="padding-bottom:20px;text-align:left">
            <span style="font-size:18px;font-weight:700;color:#ede9e0;letter-spacing:-0.5px">Prolifier</span>
          </td>
        </tr>

        <tr>
          <td style="background-color:#17201c;border-radius:12px;border:1px solid #222d27;overflow:hidden">
            <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
              <tr>
                <td style="background-color:#3b9b7b;height:3px;font-size:0;line-height:0">&nbsp;</td>
              </tr>
              <tr>
                <td style="padding:32px">
                  ${body}
                </td>
              </tr>
              <tr>
                <td style="padding:16px 32px;border-top:1px solid #222d27">
                  <p style="margin:0;font-size:12px;color:#4a5c52;text-align:center">
                    This is an automated notification from <a href="https://prolifier.com" style="color:#3b9b7b;text-decoration:none">prolifier.com</a>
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

export function buildSecurityEmail(text: string, detail?: string): string {
  return baseTemplate(`
    <p style="margin:0 0 4px;font-size:12px;color:#e87d30;font-weight:600;text-transform:uppercase;letter-spacing:0.5px">Security Alert</p>
    <p style="margin:0 0 12px;font-size:18px;font-weight:700;color:#ede9e0;line-height:1.4">${text}</p>
    ${detail ? `<p style="margin:0 0 16px;font-size:13px;color:#928d82;line-height:1.6">${detail}</p>` : ""}
    <table cellpadding="0" cellspacing="0" role="presentation" style="background-color:#2a1a0a;border:1px solid #4a2e0a;border-radius:8px;padding:12px 16px;margin-bottom:20px;width:100%">
      <tr><td>
        <p style="margin:0;font-size:13px;color:#e87d30;line-height:1.6">If this was not you, secure your account immediately by changing your password.</p>
      </td></tr>
    </table>
    <p style="margin:0"><a href="https://prolifier.com/settings" style="display:inline-block;padding:10px 20px;background-color:#3b9b7b;color:#111815;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px">Review Login Activity</a></p>
  `);
}

export function buildNotificationEmail(text: string, actionUrl?: string): string {
  const cta = actionUrl
    ? `<p style="margin:24px 0 0"><a href="https://prolifier.com${actionUrl}" style="display:inline-block;padding:10px 20px;background-color:#3b9b7b;color:#111815;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px">Open Prolifier</a></p>`
    : "";

  return baseTemplate(`
    <p style="margin:0 0 4px;font-size:12px;color:#3b9b7b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px">Notification</p>
    <p style="margin:0 0 12px;font-size:18px;font-weight:700;color:#ede9e0;line-height:1.4">${text}</p>
    <p style="margin:0;font-size:14px;color:#928d82;line-height:1.6">Open Prolifier to respond.</p>
    ${cta}
  `);
}
