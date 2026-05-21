import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth";
import { validate } from "../middleware/validate";
import { subscribe, unsubscribe, getVapidPublicKey, subscribeSchema } from "../controllers/pushController";

const router = Router();
router.use(requireAuth as any);

router.get("/vapid-public-key", getVapidPublicKey as any);
router.post("/subscribe", validate(subscribeSchema), subscribe as any);
router.post("/unsubscribe", unsubscribe as any);

export default router;
