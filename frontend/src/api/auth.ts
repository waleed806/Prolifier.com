import { API_URL, apiPost } from "./client";

export interface ProviderCheckResult {
  allowed: boolean;
  provider: string;
  error?: string;
}

// Raw unauthenticated fetch — no token needed for pre-auth checks.
// Fails open on network errors so a backend outage never breaks auth.
async function checkProvider(path: string, email: string): Promise<ProviderCheckResult> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const json = await res.json();
    if (json.success) return { allowed: true, provider: json.data?.provider ?? "unknown" };
    return { allowed: false, provider: json.provider ?? "unknown", error: json.error };
  } catch {
    // Network / backend unavailable — fail open so auth isn't broken.
    return { allowed: true, provider: "unknown" };
  }
}

export const checkSignupProvider = (email: string) =>
  checkProvider("/api/auth/check-signup", email);

export const checkResetProvider = (email: string) =>
  checkProvider("/api/auth/check-reset", email);

// Called when a Google+email conflict is detected — removes the Google identity
// from auth.identities via the backend service role before signing out.
// Accepts the access token directly so we don't call refreshSession() (which can
// fail mid-OAuth-redirect when the session is in a transitional state).
export async function removeGoogleIdentity(accessToken: string): Promise<void> {
  try {
    const res = await fetch(`${API_URL}/api/auth/remove-google-identity`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const result = await res.json();
    console.log("[auth] removeGoogleIdentity result:", result);
  } catch (err) {
    console.error("[auth] removeGoogleIdentity failed:", err);
    // Non-fatal — sign-out proceeds regardless
  }
}
