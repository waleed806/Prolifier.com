import "dotenv/config";
import * as Sentry from "@sentry/node";
import http from "http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import compression from "compression";
import { initSocketServer } from "./lib/socketServer";

// ── Sentry — must init before any other imports that touch Express ────────────
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV ?? "development",
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,
  });
}

import postsRouter from "./routes/posts";
import connectionsRouter from "./routes/connections";
import notificationsRouter from "./routes/notifications";
import messagesRouter from "./routes/messages";
import usersRouter from "./routes/users";
import uploadsRouter from "./routes/uploads";
import reportsRouter from "./routes/reports";
import feedbackRouter from "./routes/feedback";
import adminRouter from "./routes/admin";
import groupsRouter from "./routes/groups";
import searchRouter from "./routes/search";
import usernameRouter from "./routes/username";
import loginHistoryRouter from "./routes/loginHistory";
import authRouter from "./routes/auth";
import waitlistRouter from "./routes/waitlist";

const app = express();
const PORT = process.env.PORT ?? 3001;

// ── Trust proxy — required for correct client IP behind Render/Vercel/Nginx ──
// WHY: Without this, req.ip returns the load balancer IP, breaking rate limiting
// (all users appear as the same IP and hit limits together or are never limited).
app.set("trust proxy", 1);

// ── Security headers ──────────────────────────────────────────────────────────
app.use(helmet({
  // WHY: Default helmet CSP is too restrictive for API servers and adds overhead.
  // We explicitly disable contentSecurityPolicy since this is a JSON API, not HTML.
  contentSecurityPolicy: false,
  // Prevent MIME sniffing — important for file upload endpoints
  noSniff: true,
}));

// ── CORS — single config object reused for both middleware and OPTIONS handler ─
// WHY: Duplicating the CORS config means a maintenance bug where one copy is
// updated but the other isn't — allowing or blocking origins inconsistently.
const allowedOrigins = new Set([
  process.env.FRONTEND_URL ?? "http://localhost:5173",
  "http://localhost:5173",
  "https://prolifier.com",
  "https://www.prolifier.com",
  "https://app.prolifier.com",
  "https://prolifier.vercel.app",
]);

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS blocked: ${origin}`));
    }
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// ── Rate limiting ─────────────────────────────────────────────────────────────
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300,                  // max 300 requests per window per IP
  standardHeaders: true,
  legacyHeaders: false,
  // WHY: keyGenerator uses req.ip which is now correct because trust proxy is set
  keyGenerator: (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  message: { success: false, error: "Too many requests, please try again later." },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 50,                   // max 50 uploads per hour per IP
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  message: { success: false, error: "Upload limit reached, please try again later." },
});

// Max 5 new accounts per hour per IP — prevents mass throwaway account creation
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  message: { success: false, error: "Too many accounts created from this IP. Try again later." },
});

app.use("/api/", apiLimiter);
app.use("/api/uploads", uploadLimiter);
app.use("/api/auth/check-signup", signupLimiter);

// ── Response compression ──────────────────────────────────────────────────────
// WHY: JSON API responses are highly compressible (text). Compression cuts
// payload size 60-80%, reducing bandwidth costs and improving TTFB for slow
// clients. Skips already-compressed content types (images, video) automatically.
app.use(compression({
  level: 6,       // zlib level 6 — good balance of speed vs compression ratio
  threshold: 1024, // only compress responses > 1KB (tiny responses not worth the CPU)
}));

// ── Body parsing ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/health", (_, res) => res.json({ status: "ok", ts: Date.now() }));

// ── API routes ────────────────────────────────────────────────────────────────
app.use("/api/feed", postsRouter);
app.use("/api/connections", connectionsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/users", usersRouter);
app.use("/api/uploads", uploadsRouter);
app.use("/api/reports", reportsRouter);
app.use("/api/feedback", feedbackRouter);
app.use("/api/admin", adminRouter);
app.use("/api/groups", groupsRouter);
app.use("/api/search", searchRouter);
app.use("/api/username", usernameRouter);
app.use("/api/login-history", loginHistoryRouter);
app.use("/api/auth", authRouter);
app.use("/api/waitlist", waitlistRouter);

// ── 404 catch-all ────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, error: `Route ${req.method} ${req.path} not found` });
});

// ── Sentry error handler — must be before the custom error handler ────────────
if (process.env.SENTRY_DSN) {
  Sentry.setupExpressErrorHandler(app);
}

// ── Global error handler ──────────────────────────────────────────────────────
// WHY: Returning err.message verbatim leaks internal details (DB errors, file paths,
// stack traces) to clients. In production, return a generic message; log the real one.
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[error]", err.message);
  // Capture in Sentry if not already captured by errorHandler
  if (process.env.SENTRY_DSN) Sentry.captureException(err);
  const origin = req.headers.origin as string | undefined;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  // Never expose raw error messages in production
  const isProduction = process.env.NODE_ENV === "production";
  const message = isProduction ? "Internal server error" : (err.message ?? "Internal server error");
  res.status(500).json({ success: false, error: message });
});

// ── HTTP server + Socket.IO ───────────────────────────────────────────────────
// WHY: socket.io must attach to an http.Server, not directly to the express app.
// Wrapping express in http.createServer lets both REST and WebSocket share port.
const httpServer = http.createServer(app);
initSocketServer(httpServer, allowedOrigins);

httpServer.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`[server] Prolifier API + Socket.IO running on http://0.0.0.0:${PORT}`);
});

// ── Capture unhandled errors so they appear in Sentry ────────────────────────
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
  if (process.env.SENTRY_DSN) Sentry.captureException(reason);
});

process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
  if (process.env.SENTRY_DSN) Sentry.captureException(err);
});

export default app;
