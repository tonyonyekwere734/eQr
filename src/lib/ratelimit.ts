import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

// Shared rate limiting through Upstash Redis (add it from the Vercel Marketplace).
// Without Redis credentials (local development) an in-memory fallback is used.
const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const redis = url && token ? new Redis({ url, token }) : null;

if (!redis && process.env.NODE_ENV === "production") {
  console.warn("Rate limiting is running in memory only. Connect Upstash Redis before going live.");
}

const limiters = new Map<string, Ratelimit>();
const memory = new Map<string, number[]>();

function memoryLimited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (memory.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    memory.set(key, recent);
    return true;
  }
  recent.push(now);
  memory.set(key, recent);
  if (memory.size > 5000) memory.clear();
  return false;
}

// Returns true when the caller is over the limit. If Redis is down we let the request through
// (and log it) rather than lock every user out.
export async function limited(name: string, key: string, max: number, windowSeconds: number): Promise<boolean> {
  if (!redis) return memoryLimited(`${name}:${key}`, max, windowSeconds * 1000);
  const id = `${name}:${max}:${windowSeconds}`;
  let rl = limiters.get(id);
  if (!rl) {
    rl = new Ratelimit({
      redis,
      prefix: `rl:${name}`,
      limiter: Ratelimit.slidingWindow(max, `${windowSeconds} s` as `${number} s`),
    });
    limiters.set(id, rl);
  }
  try {
    const result = await rl.limit(key);
    return !result.success;
  } catch (e) {
    console.error("Rate limiter unavailable, allowing request", e);
    return false;
  }
}

// On Vercel the platform sets these headers itself, so they can be trusted there.
export const clientIp = (req: Request) =>
  req.headers.get("x-vercel-forwarded-for") ||
  req.headers.get("x-real-ip") ||
  req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
  "local";
