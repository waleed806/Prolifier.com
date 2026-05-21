import { Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";

export const subscribeSchema = z.object({
  endpoint: z.string().url(),
  p256dh: z.string().min(1),
  auth: z.string().min(1),
});

export async function subscribe(req: AuthRequest, res: Response): Promise<void> {
  const { endpoint, p256dh, auth } = req.body as z.infer<typeof subscribeSchema>;
  const userId = req.user.id;

  const { error } = await supabaseAdmin
    .from("push_subscriptions")
    .upsert({ user_id: userId, endpoint, p256dh, auth }, { onConflict: "endpoint" });

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.status(201).json({ success: true, data: null });
}

export async function unsubscribe(req: AuthRequest, res: Response): Promise<void> {
  const { endpoint } = req.body as { endpoint: string };
  const userId = req.user.id;

  if (!endpoint) { res.status(400).json({ success: false, error: "endpoint required" }); return; }

  const { error } = await supabaseAdmin
    .from("push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .eq("endpoint", endpoint);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export function getVapidPublicKey(_req: AuthRequest, res: Response): void {
  const key = process.env.VAPID_PUBLIC_KEY;
  if (!key) { res.status(503).json({ success: false, error: "Push not configured" }); return; }
  res.json({ success: true, data: { publicKey: key } });
}
