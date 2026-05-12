// src/lib/supabase.ts
// ─────────────────────────────────────────────────────────────────────────────
// Supabase client with:
// - 10-second fetch timeout (prevents infinite hanging requests)
// - Explicit client identification for Supabase logs
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing Supabase environment variables. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY."
  );
}

/**
 * Custom fetch wrapper that aborts requests after 10 seconds.
 * Without this, a single overloaded DB query can hang the entire tab
 * because the browser's default fetch has no timeout.
 */
function fetchWithTimeout(
  url: RequestInfo | URL,
  options: RequestInit = {}
): Promise<Response> {
  const controller = new AbortController();

  // Don't apply timeout to realtime WebSocket upgrades or auth token requests.
  // Auth requests (/auth/v1/token, /auth/v1/user) must not be aborted early —
  // a 10-second timeout on a slow network kills the autoRefreshToken background
  // call, which causes Supabase to emit SIGNED_OUT and log the user out randomly.
  const urlStr = url.toString();
  const isRealtime = urlStr.includes("/realtime/") || urlStr.includes("websocket");
  const isAuth = urlStr.includes("/auth/v1/");

  if (isRealtime || isAuth) {
    return fetch(url, options);
  }

  const timeoutId = setTimeout(() => {
    controller.abort();
  }, 10_000); // 10 second timeout for all DB/auth requests

  return fetch(url, {
    ...options,
    signal: options.signal ?? controller.signal,
  }).finally(() => {
    clearTimeout(timeoutId);
  });
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    // autoRefreshToken disabled: client.ts getToken() proactively refreshes at T-300s
    // (5 min before expiry), which is earlier than Supabase's internal T-60s timer.
    // Having both fire concurrently risks two simultaneous refreshSession() calls with
    // the same refresh token, triggering Supabase's reuse-detection and revoking all
    // sessions. Our deduped forceRefreshToken() handles everything.
    autoRefreshToken: false,
    persistSession: true,
    detectSessionInUrl: true,
    flowType: "implicit",
    storageKey: "prolifier_auth_v1",
  },
  global: {
    headers: {
      // Visible in Supabase dashboard logs — helps identify client versions
      "x-client-info": "prolifier-web/1.0",
    },
    fetch: fetchWithTimeout,
  },
  realtime: {
    params: {
      // Reduce realtime heartbeat frequency to lower connection overhead
      heartbeatIntervalMs: 30_000, // default is 15s; 30s halves heartbeat traffic
    },
  },
});
