import { Router } from "express";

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

  try {
    const response = await fetch("https://api.brevo.com/v3/contacts", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify({
        email,
        attributes: { FIRSTNAME: name },
        updateEnabled: true,
      }),
    });

    if (response.status === 204 || response.status === 201 || response.status === 200) {
      return res.json({ success: true });
    }

    const data = await response.json();

    // 400 with "Contact already exist" is still a success for us
    if (response.status === 400 && data?.message?.toLowerCase().includes("already exist")) {
      return res.json({ success: true });
    }

    return res.status(500).json({ success: false, error: "Failed to add to waitlist." });
  } catch {
    return res.status(500).json({ success: false, error: "Network error contacting email service." });
  }
});

export default router;
