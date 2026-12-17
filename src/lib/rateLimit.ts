import { Ratelimit } from "@upstash/ratelimit";
import { redis } from "@/lib/redis";

export const aiLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.tokenBucket(1, "60 s", 5),
    prefix: "rl:ai",
});

export const aiDailyLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.fixedWindow(30, "1 d"),
    prefix: "rl:ai:daily",
});

export const paymentLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "60 s"),
    prefix: "rl:pay",
});

export async function checkLimit(
    limiter: Ratelimit,
    key: string
): Promise<{ ok: boolean; headers: Record<string, string> }> {
    try {
        const res = await limiter.limit(key);
        const headers: Record<string, string> = {
            "X-RateLimit-Limit": String(res.limit),
            "X-RateLimit-Remaining": String(res.remaining),
            "X-RateLimit-Reset": String(res.reset),
        };

        if (!res.success) {
            const retryAfterSec = Math.max(
                1,
                Math.ceil((res.reset - Date.now()) / 1000)
            );
            headers["Retry-After"] = String(retryAfterSec);
        }

        return { ok: res.success, headers };
    } catch (err) {
        // Fail open: a Redis outage must not block paying users or core generation.
        console.warn("[rateLimit] Redis unavailable, failing open:", err);
        return { ok: true, headers: {} };
    }
}
