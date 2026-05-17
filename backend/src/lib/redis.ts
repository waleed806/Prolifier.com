import Redis from "ioredis";

let _client: Redis | null = null;

export function getRedis(): Redis | null {
  if (_client) return _client;
  const url = process.env.REDIS_URL;
  if (!url) return null;

  _client = new Redis(url, {
    retryStrategy: (times) => Math.min(times * 500, 5_000),
    maxRetriesPerRequest: 1,
    enableOfflineQueue: true,  // allow commands to queue while connecting
    lazyConnect: false,        // connect immediately so adapter is ready
    tls: url.startsWith("rediss://") ? {} : undefined,
  });

  _client.on("connect", () => console.log("[Redis] connected"));
  _client.on("ready",   () => console.log("[Redis] ready"));
  _client.on("error",   (e) => console.error("[Redis] error:", e.message));

  return _client;
}

export async function waitForRedis(): Promise<Redis | null> {
  const client = getRedis();
  if (!client) return null;
  if (client.status === "ready") return client;
  await new Promise<void>((resolve) => client.once("ready", resolve));
  return client;
}
