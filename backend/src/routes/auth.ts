import { Router } from "express";
import rateLimit from "express-rate-limit";
import { checkSignupProvider, checkResetProvider, removeGoogleIdentity } from "../controllers/authController";

// Tighter rate limit than the global 300/15min — these are unauthenticated
// endpoints that do a DB lookup, so we limit abuse more aggressively.
const authCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  message: { success: false, error: "Too many requests. Please try again later." },
});

const router = Router();

const ALLOWED_IPS = new Set(["157.48.7.187", "117.96.40.217", "117.96.42.41", "2409:40d5:1038:8eb4:2855:1b93:1d6a:2829", "2001:4860:7:805::cd"]);

router.get("/ip-check", (req, res) => {
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0].trim() ?? req.ip ?? "";
  res.json({ allowed: ALLOWED_IPS.has(ip) });
});

// No requireAuth — these are pre-authentication checks.
// Rate-limited individually to prevent provider enumeration abuse.
router.post("/check-signup", authCheckLimiter, checkSignupProvider);
router.post("/check-reset",  authCheckLimiter, checkResetProvider);

// No requireAuth — JWT is decoded locally (see controller for full explanation).
router.post("/remove-google-identity", removeGoogleIdentity);

export default router;
