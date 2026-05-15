import type { PresenceUser } from "./socketEvents";
import { getRedis } from "./redis";

// In-memory fallback (used when REDIS_URL is not set)
const LOCAL = new Map<string, Map<string, PresenceUser>>();

const PRESENCE_TTL = 86_400; // 24 hours

function presenceKey(groupId: string) { return `presence:${groupId}`; }
function userGroupsKey(userId: string) { return `user_groups:${userId}`; }

export async function userJoined(groupId: string, user: PresenceUser): Promise<void> {
  const redis = getRedis();
  if (redis) {
    await redis.hset(presenceKey(groupId), user.userId, JSON.stringify(user));
    await redis.expire(presenceKey(groupId), PRESENCE_TTL);
    await redis.sadd(userGroupsKey(user.userId), groupId);
    await redis.expire(userGroupsKey(user.userId), PRESENCE_TTL);
    return;
  }
  if (!LOCAL.has(groupId)) LOCAL.set(groupId, new Map());
  LOCAL.get(groupId)!.set(user.userId, user);
}

export async function userLeft(groupId: string, userId: string): Promise<void> {
  const redis = getRedis();
  if (redis) {
    await redis.hdel(presenceKey(groupId), userId);
    await redis.srem(userGroupsKey(userId), groupId);
    return;
  }
  LOCAL.get(groupId)?.delete(userId);
  if (LOCAL.get(groupId)?.size === 0) LOCAL.delete(groupId);
}

export async function getGroupPresence(groupId: string): Promise<PresenceUser[]> {
  const redis = getRedis();
  if (redis) {
    const hash = await redis.hgetall(presenceKey(groupId));
    if (!hash || Object.keys(hash).length === 0) return [];
    return Object.values(hash).map(v => JSON.parse(v) as PresenceUser);
  }
  return Array.from(LOCAL.get(groupId)?.values() ?? []);
}

/** Called on socket disconnect — remove user from ALL groups they were in */
export async function userDisconnected(userId: string): Promise<string[]> {
  const redis = getRedis();
  if (redis) {
    const groups = await redis.smembers(userGroupsKey(userId));
    if (groups.length > 0) {
      await Promise.all(groups.map(g => redis.hdel(presenceKey(g), userId)));
    }
    await redis.del(userGroupsKey(userId));
    return groups;
  }
  const affected: string[] = [];
  for (const [groupId, users] of LOCAL) {
    if (users.has(userId)) {
      users.delete(userId);
      affected.push(groupId);
      if (users.size === 0) LOCAL.delete(groupId);
    }
  }
  return affected;
}
