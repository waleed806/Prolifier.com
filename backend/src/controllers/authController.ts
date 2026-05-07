import { Request, Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";

type ProviderType = "google" | "email" | "linked" | "unknown";

// Internal only — never exposed as a public endpoint.
// Calls the service-role-only RPC that reads auth.identities directly.
async function getUserProviderByEmail(email: string): Promise<ProviderType> {
  const { data, error } = await supabaseAdmin.rpc("get_user_provider_by_email", {
    p_email: email.toLowerCase().trim(),
  });
  if (error) throw new Error(error.message);
  return (data as ProviderType) ?? "unknown";
}

const emailSchema = z.object({
  email: z.string().email().max(254),
});

// POST /api/auth/check-signup
// Called by frontend BEFORE supabase.auth.signUp().
// Blocks if email already has google or email provider.
export async function checkSignupProvider(req: Request, res: Response): Promise<void> {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Invalid email address." });
    return;
  }

  try {
    const provider = await getUserProviderByEmail(parsed.data.email);

    if (provider === "google") {
      res.status(409).json({
        success: false,
        provider: "google",
        error: "This account is registered with Google. Please login using Google.",
      });
      return;
    }

    if (provider === "email") {
      res.status(409).json({
        success: false,
        provider: "email",
        error: "User already registered. Please login.",
      });
      return;
    }

    // "linked" or "unknown" → let Supabase handle it
    res.json({ success: true, data: { provider } });
  } catch (err: any) {
    console.error("[checkSignupProvider]", err?.message);
    // Fail open — if provider check fails, let the signup proceed.
    // Supabase itself will block duplicate signups.
    res.json({ success: true, data: { provider: "unknown" } });
  }
}

// POST /api/auth/check-reset
// Called by frontend BEFORE supabase.auth.resetPasswordForEmail().
// Blocks Google-only accounts from requesting a password reset.
export async function checkResetProvider(req: Request, res: Response): Promise<void> {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Invalid email address." });
    return;
  }

  try {
    const provider = await getUserProviderByEmail(parsed.data.email);

    if (provider === "google") {
      res.status(409).json({
        success: false,
        provider: "google",
        error: "This account is registered with Google. Please login using Google.",
      });
      return;
    }

    // email, linked, unknown → allow reset
    res.json({ success: true, data: { provider } });
  } catch (err: any) {
    console.error("[checkResetProvider]", err?.message);
    // Fail open — let Supabase's reset flow handle edge cases.
    res.json({ success: true, data: { provider: "unknown" } });
  }
}

// POST /api/auth/remove-google-identity  (requireAuth)
// When the frontend detects a Google+email conflict, it calls this endpoint so
// the Google identity is permanently deleted from auth.identities before sign-out.
// Uses the Supabase Admin REST API (service role) which CAN modify auth.identities
// even when SQL Editor can't (different privilege path than DDL on the auth schema).
export async function removeGoogleIdentity(req: AuthRequest, res: Response): Promise<void> {
  const userId     = req.user.id;
  const supabaseUrl = process.env.SUPABASE_URL!;
  const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  try {
    // List identities via Admin REST API
    const listRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}/identities`, {
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
      },
    });

    if (!listRes.ok) {
      const body = await listRes.text();
      console.error("[removeGoogleIdentity] list identities failed:", body);
      res.status(500).json({ success: false, error: "Failed to list identities." });
      return;
    }

    const identities: Array<{ id: string; provider: string }> = await listRes.json();
    const googleIdentity = identities.find((i) => i.provider === "google");

    if (!googleIdentity) {
      // Already gone — idempotent
      res.json({ success: true, data: { removed: false } });
      return;
    }

    // Delete the Google identity
    const delRes = await fetch(
      `${supabaseUrl}/auth/v1/admin/users/${userId}/identities/${googleIdentity.id}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
        },
      }
    );

    if (!delRes.ok) {
      const body = await delRes.text();
      console.error("[removeGoogleIdentity] delete identity failed:", body);
      res.status(500).json({ success: false, error: "Failed to remove Google identity." });
      return;
    }

    console.log(`[removeGoogleIdentity] removed Google identity for uid=${userId}`);
    res.json({ success: true, data: { removed: true } });
  } catch (err: any) {
    console.error("[removeGoogleIdentity] unexpected error:", err?.message);
    res.status(500).json({ success: false, error: "Internal error." });
  }
}
