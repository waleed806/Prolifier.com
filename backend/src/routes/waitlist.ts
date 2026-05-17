import { Router } from "express";
import https from "https";

const router = Router();

router.post("/", async (req, res) => {
  const { name, email } = req.body as { name?: string; email?: string };

  if (!name || !email || !email.includes("@")) {
    return res.status(400).json({ success: false, error: "Name and valid email are required." });
  }

  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ success: false, error: "Waitlist not configured." });
  }

  const payload = JSON.stringify({
    email,
    attributes: { FIRSTNAME: name },
    updateEnabled: true,
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const reqBrevo = https.request(
        {
          hostname: "api.brevo.com",
          path: "/v3/contacts",
          method: "POST",
          headers: {
            "api-key": apiKey,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        },
        (brevoRes) => {
          let body = "";
          brevoRes.on("data", (chunk) => { body += chunk; });
          brevoRes.on("end", () => {
            const status = brevoRes.statusCode ?? 500;
            if (status === 200 || status === 201 || status === 204) return resolve();
            try {
              const data = JSON.parse(body);
              if (data?.message?.toLowerCase().includes("already exist")) return resolve();
            } catch { /* ignore parse error */ }
            reject(new Error(`Brevo error ${status}: ${body}`));
          });
        }
      );
      reqBrevo.on("error", reject);
      reqBrevo.write(payload);
      reqBrevo.end();
    });

    return res.json({ success: true });
  } catch (err) {
    console.error("[waitlist]", err);
    return res.status(500).json({ success: false, error: "Failed to add to waitlist." });
  }
});

export default router;
