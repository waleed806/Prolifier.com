import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth";
import { trackLogin, getDevices, getLoginHistory, signOutDevice, signOutOthers } from "../controllers/loginHistoryController";

const router = Router();

router.post(  "/track",             requireAuth as any, trackLogin as any);
router.get(   "/devices",           requireAuth as any, getDevices as any);
router.get(   "/history",           requireAuth as any, getLoginHistory as any);
router.post(  "/sign-out-device",   requireAuth as any, signOutDevice as any);
router.post(  "/sign-out-others",   requireAuth as any, signOutOthers as any);

export default router;
