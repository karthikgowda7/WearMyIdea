import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/redis", () => ({ redis: {} }));

import { checkLimit } from "@/lib/rateLimit";

describe("checkLimit", () => {
    it("returns ok:false with Retry-After header when blocked", async () => {
        const fakeLimiter = {
            limit: vi.fn().mockResolvedValue({
                success: false,
                limit: 5,
                remaining: 0,
                reset: Date.now() + 30_000,
            }),
        } as never;

        const res = await checkLimit(fakeLimiter, "user_1");
        expect(res.ok).toBe(false);
        expect(Number(res.headers["Retry-After"])).toBeGreaterThan(0);
    });

    it("fails open (ok:true) when Redis throws", async () => {
        const brokenLimiter = {
            limit: vi.fn().mockRejectedValue(new Error("Redis connection refused")),
        } as never;

        const res = await checkLimit(brokenLimiter, "user_1");
        expect(res.ok).toBe(true);
    });
});
