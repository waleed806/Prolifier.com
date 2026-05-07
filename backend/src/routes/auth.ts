import { Router } from "express";
import rateLimit from "express-rate-limit";
import { checkSignupProvider, checkResetProvider, removeGoogleIdentity } from "../controllers/authController";
import { requireAuth } from "../middleware/requireAuth";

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

// No requireAuth — these are pre-authentication checks.
// Rate-limited individually to prevent provider enumeration abuse.
router.post("/check-signup", authCheckLimiter, checkSignupProvider);
router.post("/check-reset",  authCheckLimiter, checkResetProvider);

// Authenticated — removes Google identity when a conflict is detected on the client.
router.post("/remove-google-identity", requireAuth, removeGoogleIdentity);

export default router;
