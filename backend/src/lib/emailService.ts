const BREVO_API = "https://api.brevo.com/v3/smtp/email";

interface EmailOptions {
  to: string;
  toName?: string;
  subject: string;
  text: string;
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
        textContent: opts.text,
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

export function buildSecurityEmail(text: string, detail?: string): string {
  const lines = [
    "Security Alert — Prolifier",
    "",
    text,
  ];
  if (detail) lines.push("", detail);
  lines.push(
    "",
    "If this wasn't you, secure your account immediately by changing your password.",
    "",
    "Review your login activity: https://prolifier.com/settings"
  );
  return lines.join("\n");
}

export function buildNotificationEmail(text: string, actionUrl?: string): string {
  const lines = [text, ""];
  if (actionUrl) {
    lines.push(`Open Prolifier: https://prolifier.com${actionUrl}`);
  } else {
    lines.push("Open Prolifier: https://prolifier.com");
  }
  return lines.join("\n");
}
