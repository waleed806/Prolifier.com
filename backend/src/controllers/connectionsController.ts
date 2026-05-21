import { Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";
import { notifyUser } from "../lib/notifyUser";

export const sendRequestSchema = z.object({
  receiverId: z.string().uuid(),
});

export async function getConnections(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;

  const { data, error } = await supabaseAdmin
    .from("connections")
    .select("requester_id, receiver_id, status, created_at")
    .or(`requester_id.eq.${userId},receiver_id.eq.${userId}`)
    .in("status", ["accepted", "pending"])
    .limit(2000);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

// Returns another user's accepted connections — uses supabaseAdmin to bypass RLS
export async function getUserConnections(req: AuthRequest, res: Response): Promise<void> {
  const { userId } = req.params;

  // Check if the target user has hidden their connections
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("show_connections")
    .eq("id", userId)
    .single();

  const { data: connData, error: connError } = await supabaseAdmin
    .from("connections")
    .select("requester_id, receiver_id")
    .or(`requester_id.eq.${userId},receiver_id.eq.${userId}`)
    .eq("status", "accepted")
    .limit(2000);

  if (connError) { res.status(500).json({ success: false, error: connError.message }); return; }

  const peerIds = (connData || []).map((r: any) =>
    r.requester_id === userId ? r.receiver_id : r.requester_id
  );
  const count = peerIds.length;

  if (profile && profile.show_connections === false) {
    res.json({ success: true, data: { list: [], hidden: true, count } });
    return;
  }

  if (count === 0) { res.json({ success: true, data: { list: [], hidden: false, count: 0 } }); return; }

  const { data: profiles, error: profErr } = await supabaseAdmin
    .from("profiles")
    .select("id, name, avatar, avatar_url, color, location")
    .in("id", peerIds);

  if (profErr) { res.status(500).json({ success: false, error: profErr.message }); return; }

  res.json({ success: true, data: { list: profiles || [], hidden: false, count } });
}

export async function getPendingRequests(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;

  const { data, error } = await supabaseAdmin
    .from("connections")
    .select("requester_id, created_at, profiles:requester_id (id, name, avatar, color, avatar_url)")
    .eq("receiver_id", userId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

export async function sendRequest(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { receiverId } = req.body as z.infer<typeof sendRequestSchema>;

  if (receiverId === userId) {
    res.status(400).json({ success: false, error: "Cannot connect with yourself" });
    return;
  }

  // Check receiver exists and is not deleted
  const { data: receiver } = await supabaseAdmin
    .from("profiles")
    .select("id, name")
    .eq("id", receiverId)
    .single();

  if (!receiver) { res.status(404).json({ success: false, error: "User not found" }); return; }

  // Check not blocked
  const { data: block } = await supabaseAdmin
    .from("blocks")
    .select("id")
    .or(`and(blocker_id.eq.${userId},blocked_id.eq.${receiverId}),and(blocker_id.eq.${receiverId},blocked_id.eq.${userId})`)
    .maybeSingle();

  if (block) { res.status(403).json({ success: false, error: "Cannot connect: user is blocked" }); return; }

  const { data, error } = await supabaseAdmin
    .from("connections")
    .insert({ requester_id: userId, receiver_id: receiverId, status: "pending" })
    .select()
    .single();

  if (error?.code === "23505") { res.status(409).json({ success: false, error: "Request already sent" }); return; }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  const { data: requester } = await supabaseAdmin.from("profiles").select("name").eq("id", userId).single();
  const requesterName = requester?.name ?? "Someone";
  notifyUser({ userId: receiverId, actorId: userId, type: "match", text: `${requesterName} wants to connect with you`, action: "/discover" });

  res.status(201).json({ success: true, data });
}

// Returns current user's connections sorted by DM message frequency (for share dialog)
export async function getShareSuggestions(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;

  const { data: connData } = await supabaseAdmin
    .from("connections")
    .select("requester_id, receiver_id")
    .or(`requester_id.eq.${userId},receiver_id.eq.${userId}`)
    .eq("status", "accepted");

  if (!connData || connData.length === 0) {
    res.json({ success: true, data: [] });
    return;
  }

  const peerIds = connData.map((r: any) =>
    r.requester_id === userId ? r.receiver_id : r.requester_id
  );

  const [{ data: msgData }, { data: profiles }] = await Promise.all([
    supabaseAdmin
      .from("messages")
      .select("sender_id, receiver_id")
      .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
      .order("created_at", { ascending: false })
      .limit(500),
    supabaseAdmin
      .from("profiles")
      .select("id, name, avatar, avatar_url, color")
      .in("id", peerIds),
  ]);

  const msgCounts: Record<string, number> = {};
  for (const msg of (msgData || [])) {
    const peer = msg.sender_id === userId ? msg.receiver_id : msg.sender_id;
    if (peerIds.includes(peer)) msgCounts[peer] = (msgCounts[peer] || 0) + 1;
  }

  const sorted = [...peerIds]
    .sort((a, b) => (msgCounts[b] || 0) - (msgCounts[a] || 0))
    .map(id => (profiles || []).find((p: any) => p.id === id))
    .filter(Boolean);

  res.json({ success: true, data: sorted });
}

export async function acceptRequest(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { requesterId } = req.params;

  const { data, error } = await supabaseAdmin
    .from("connections")
    .update({ status: "accepted" })
    .eq("requester_id", requesterId)
    .eq("receiver_id", userId)
    .eq("status", "pending")
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  if (!data) { res.status(404).json({ success: false, error: "Pending request not found" }); return; }

  const { data: accepter } = await supabaseAdmin.from("profiles").select("name").eq("id", userId).single();
  const accepterName = accepter?.name ?? "Someone";
  notifyUser({ userId: requesterId, actorId: userId, type: "match", text: `${accepterName} accepted your connection request`, action: "/discover" });

  res.json({ success: true, data });
}

export async function declineRequest(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { requesterId } = req.params;

  const { error } = await supabaseAdmin
    .from("connections")
    .delete()
    .eq("requester_id", requesterId)
    .eq("receiver_id", userId);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function removeConnection(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { otherId } = req.params;

  const { error } = await supabaseAdmin
    .from("connections")
    .delete()
    .or(
      `and(requester_id.eq.${userId},receiver_id.eq.${otherId}),and(requester_id.eq.${otherId},receiver_id.eq.${userId})`
    );

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function markRequestsRead(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;

  const { error } = await supabaseAdmin
    .from("connections")
    .update({ read: true })
    .eq("receiver_id", userId)
    .eq("status", "pending")
    .eq("read", false);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}
