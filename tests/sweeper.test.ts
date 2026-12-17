import { describe, it, expect, vi, beforeEach } from "vitest";
import { GenerationStatus } from "@prisma/client";
import { prismaMock } from "./mocks/prisma";

const { mockEnqueueOrder, mockEnqueueGen } = vi.hoisted(() => ({
    mockEnqueueOrder: vi.fn(),
    mockEnqueueGen: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/qstash", () => ({
    enqueueFulfillmentJob: mockEnqueueOrder,
    enqueueGenerationJob: mockEnqueueGen,
}));

import { GET } from "@/app/api/cron/sweep-stuck-orders/route";

function makeReq() {
    return new Request("http://localhost/api/cron/sweep-stuck-orders", {
        headers: { authorization: "Bearer cron_secret" },
    });
}

describe("GET /api/cron/sweep-stuck-orders", () => {
    beforeEach(() => {
        process.env.CRON_SECRET = "cron_secret";
        mockEnqueueOrder.mockResolvedValue({});
        mockEnqueueGen.mockResolvedValue({});
    });

    it("re-enqueues PAID orders > 10m, resets RUNNING jobs > 5m, and fails attemptCount >= 3", async () => {
        prismaMock.order.findMany.mockResolvedValue([{ id: "ord_1" }] as never);
        prismaMock.generationJob.findMany.mockResolvedValue([
            { id: "job_retry", attemptCount: 1 },
            { id: "job_fail", attemptCount: 3 },
        ] as never);
        prismaMock.generationJob.updateMany.mockResolvedValue({ count: 1 });

        const res = await GET(makeReq());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.enqueued).toBe(1);
        expect(body.jobsRequeued).toBe(1);
        expect(body.jobsFailed).toBe(1);
        expect(mockEnqueueOrder).toHaveBeenCalledWith("ord_1", "ord_1");
        expect(mockEnqueueGen).toHaveBeenCalledWith("job_retry", "job_retry-sweep-1");
        expect(prismaMock.generationJob.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "job_fail", status: GenerationStatus.RUNNING },
                data: expect.objectContaining({
                    status: GenerationStatus.FAILED,
                    error: "timed out",
                }),
            })
        );
    });
});
