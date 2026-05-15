export interface PendingDm {
  type: "dm";
  clientId: string;
  receiverId: string;
  text: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  mediaUrls: string[] | null;
  replyToId: string | null;
  replyToText: string | null;
  queuedAt: number;
}

export interface PendingGroupMsg {
  type: "group";
  clientId: string;
  groupId: string;
  text: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  replyToId: string | null;
  queuedAt: number;
}

export type PendingMessage = PendingDm | PendingGroupMsg;

const KEY = "prolifier:pending_msgs";

export function getPendingQueue(): PendingMessage[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); }
  catch { return []; }
}

function save(queue: PendingMessage[]): void {
  localStorage.setItem(KEY, JSON.stringify(queue));
}

export function addToPendingQueue(msg: PendingMessage): void {
  const q = getPendingQueue();
  if (q.some(m => m.clientId === msg.clientId)) return;
  q.push(msg);
  save(q);
}

export function removeFromPendingQueue(clientId: string): void {
  save(getPendingQueue().filter(m => m.clientId !== clientId));
}
