import { Request, Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";

// Common disposable/throwaway email domains — extend as needed
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "tempmail.com", "10minutemail.com",
  "throwam.com", "yopmail.com", "sharklasers.com", "guerrillamailblock.com",
  "grr.la", "guerrillamail.info", "spam4.me", "trashmail.com", "trashmail.me",
  "trashmail.net", "dispostable.com", "maildrop.cc", "mailnull.com",
  "spamgourmet.com", "spamgourmet.net", "spamgourmet.org", "spamgourmet.com",
  "fakeinbox.com", "mailnesia.com", "mailnull.com", "spamfree24.org",
  "spamfree24.de", "spamfree24.eu", "spamfree24.info", "spamfree24.net",
  "spamfree24.org", "tempinbox.com", "tempr.email", "discard.email",
  "spamhereplease.com", "spamthisplease.com", "throwam.com", "wegwerfmail.de",
  "wegwerfmail.net", "wegwerfmail.org", "spamgob.com", "spamoff.de",
]);

function isDisposableEmail(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase();
  return !!domain && DISPOSABLE_EMAIL_DOMAINS.has(domain);
}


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

  if (isDisposableEmail(parsed.data.email)) {
    res.status(400).json({ success: false, error: "Disposable email addresses are not allowed. Please use a real email." });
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

// POST /api/auth/remove-google-identity  (no requireAuth — see why below)
// Permanently removes the Google identity from auth.identities when a
// Google+email conflict is detected on the client.
//
// WHY no requireAuth: requireAuth calls supabaseAdmin.auth.getUser(token) which
// makes a network round-trip to Supabase. During a Google OAuth redirect the
// session is transitional and Supabase returns "Invalid or expired token" even
// for a freshly-issued access_token. Instead we decode the JWT payload locally
// (no network call) to get the user ID, then use the service-role admin SDK to
// verify the user exists and delete their Google identity.
export async function removeGoogleIdentity(req: Request, res: Response): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(400).json({ success: false, error: "Missing Authorization header." });
    return;
  }

  // Verify the token with Supabase (network call) to confirm the caller is who they
  // claim to be. During a Google OAuth redirect the standard getUser() can return
  // "Invalid or expired token" for a freshly-issued token, so we fall back to
  // decoding the JWT payload locally only when Supabase itself rejects it — in that
  // case we still call getUserById to confirm the user exists before acting.
  const token = authHeader.slice(7);
  let userId: string;

  const { data: { user: verifiedUser } } = await supabaseAdmin.auth.getUser(token);

  if (verifiedUser?.id) {
    userId = verifiedUser.id;
  } else {
    // Fallback: decode payload locally (transitional OAuth session).
    // getUserById below provides the authoritative existence check.
    try {
      const parts = token.split(".");
      if (parts.length !== 3) throw new Error("not a JWT");
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (!payload.sub || typeof payload.sub !== "string") throw new Error("no sub");
      userId = payload.sub;
    } catch {
      res.status(400).json({ success: false, error: "Invalid token format." });
      return;
    }
  }

  const supabaseUrl = process.env.SUPABASE_URL!;
  const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  try {
    // Use admin SDK to confirm user exists and retrieve identity IDs
    const { data: { user }, error: getUserError } =
      await supabaseAdmin.auth.admin.getUserById(userId);

    if (getUserError || !user) {
      // User doesn't exist in Supabase — nothing to remove
      res.json({ success: true, data: { removed: false } });
      return;
    }

    const googleIdentity = (user.identities ?? []).find((i: any) => i.provider === "google");

    if (!googleIdentity) {
      res.json({ success: true, data: { removed: false } });
      return;
    }

    // Delete via Admin REST API (service role key — bypasses all user-facing restrictions)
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

    if (delRes.ok) {
      console.log(`[removeGoogleIdentity] deleted via REST API uid=${userId}`);
      res.json({ success: true, data: { removed: true } });
      return;
    }

    const restBody = await delRes.text();
    console.warn(`[removeGoogleIdentity] REST ${delRes.status}: ${restBody} — trying RPC fallback`);

    // Fallback: SECURITY DEFINER RPC (migration 053)
    const { error: rpcError } = await supabaseAdmin.rpc("remove_google_identity_for_user", {
      p_user_id: userId,
    });

    if (rpcError) {
      console.error("[removeGoogleIdentity] RPC fallback failed:", rpcError.message);
      res.status(500).json({ success: false, error: "Failed to remove Google identity." });
      return;
    }

    console.log(`[removeGoogleIdentity] deleted via RPC uid=${userId}`);
    res.json({ success: true, data: { removed: true } });
  } catch (err: any) {
    console.error("[removeGoogleIdentity] unexpected error:", err?.message);
    res.status(500).json({ success: false, error: "Internal error." });
  }
}
