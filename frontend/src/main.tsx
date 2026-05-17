import * as Sentry from "@sentry/react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App.tsx";
import "./index.css";

if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    // Only trace 10% of requests in production to stay within free quota
    tracesSampleRate: import.meta.env.PROD ? 0.1 : 1.0,
    // Capture 10% of sessions for replay (shows what user did before crash)
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        maskAllText: false,
        blockAllMedia: false,
      }),
    ],
    // Don't send errors caused by browser extensions or bots
    ignoreErrors: [
      "ResizeObserver loop limit exceeded",
      "Non-Error promise rejection captured",
      /^Loading chunk \d+ failed/,
    ],
  });
}

// IP gate — only allow whitelisted IPs during pre-launch
(async () => {
  try {
    const res = await fetch(`${import.meta.env.VITE_API_URL}/api/auth/ip-check`);
    const data = await res.json();
    if (!data.allowed) {
      window.location.replace("https://prolifier.com");
      return;
    }
  } catch {
    // If the check fails (network error), allow through to avoid locking out on backend downtime
  }
})();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Re-use cached data for 60 seconds before background-refetching.
      // Eliminates duplicate network calls when the user navigates between
      // pages within the same session.
      staleTime: 60_000,
      // Keep unused query results in cache for 5 minutes before GC.
      gcTime: 5 * 60_000,
      // Don't hammer the server on transient network errors — retry once.
      retry: 1,
      // Don't refetch just because the window regained focus (Feed already
      // handles this with its own 90-second visibilitychange throttle).
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
);
