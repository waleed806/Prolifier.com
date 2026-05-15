import Redis from "ioredis";

let _client: Redis | null = null;

export function getRedis(): Redis | null {
  if (_client) return _client;
  const url = process.env.REDIS_URL;
  if (!url) return null;

  _client = new Redis(url, {
    retryStrategy: (times) => Math.min(times * 500, 5_000),
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
  });

  _client.on("connect", () => console.log("[Redis] connected"));
  _client.on("error",   (e) => console.error("[Redis] error:", e.message));

  return _client;
}
