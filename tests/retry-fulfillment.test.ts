import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrderStatus } from "@prisma/client";
import { prismaMock } from "./mocks/prisma";

const { mockAuth, mockEnqueue } = vi.hoisted(() => ({
    mockAuth: vi.fn(),
    mockEnqueue: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mockAuth }));
vi.mock("@/lib/qstash", () => ({ enqueueFulfillmentJob: mockEnqueue }));

import { POST } from "@/app/api/retry-fulfillment/route";

function makeReq(orderId: string) {
    return new Request("http://localhost/api/retry-fulfillment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
    });
}

describe("POST /api/retry-fulfillment", () => {
    beforeEach(() => {
        mockAuth.mockResolvedValue({ userId: "clerk_1" });
        prismaMock.user.findUnique.mockResolvedValue({ id: "usr_1", clerkId: "clerk_1" } as never);
    });

    it("returns one 200 and one 409 on concurrent retries", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            id: "ord_1",
            userId: "usr_1",
            status: OrderStatus.FULFILLMENT_FAILED,
            printroveOrderId: null,
            attemptCount: 1,
        } as never);
        prismaMock.order.updateMany
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValueOnce({ count: 0 });
        mockEnqueue.mockResolvedValue({});

        const [r1, r2] = await Promise.all([
            POST(makeReq("ord_1")),
            POST(makeReq("ord_1")),
        ]);

        const statuses = [r1.status, r2.status].sort();
        expect(statuses).toEqual([200, 409]);
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
    });

    it("returns 403 when caller is not the order owner", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            id: "ord_1",
            userId: "usr_other",
            status: OrderStatus.FULFILLMENT_FAILED,
            printroveOrderId: null,
        } as never);

        const res = await POST(makeReq("ord_1"));
        expect(res.status).toBe(403);
    });
});
