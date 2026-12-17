import { describe, it, expect, vi, beforeEach } from "vitest";
import { GenerationStatus } from "@prisma/client";
import { prismaMock } from "./mocks/prisma";

const { mockVerify, mockRunGen } = vi.hoisted(() => ({
    mockVerify: vi.fn(),
    mockRunGen: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@upstash/qstash", () => ({
    Receiver: vi.fn().mockImplementation(() => ({ verify: mockVerify })),
}));
vi.mock("@/lib/generation", async () => {
    const actual = await vi.importActual<typeof import("@/lib/generation")>("@/lib/generation");
    return {
        ...actual,
        runDesignGeneration: mockRunGen,
    };
});

import { POST } from "@/app/api/jobs/generate/route";

function makeReq(jobId: string) {
    return new Request("http://localhost/api/jobs/generate", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "upstash-signature": "sig_ok",
        },
        body: JSON.stringify({ jobId }),
    });
}

describe("POST /api/jobs/generate", () => {
    beforeEach(() => {
        process.env.QSTASH_CURRENT_SIGNING_KEY = "k1";
        process.env.QSTASH_NEXT_SIGNING_KEY = "k2";
        mockVerify.mockResolvedValue(true);
    });

    it("claims QUEUED->RUNNING and marks SUCCEEDED with designId", async () => {
        prismaMock.generationJob.findUnique.mockResolvedValue({
            id: "job_1",
            userId: "usr_1",
            prompt: "samurai cat",
            status: GenerationStatus.QUEUED,
            attemptCount: 0,
        } as never);
        prismaMock.generationJob.updateMany.mockResolvedValue({ count: 1 });
        mockRunGen.mockResolvedValue({
            design: { id: "des_1" },
            provider: "gemini-2.5-flash -> pollinations:turbo@1536",
        });

        const res = await POST(makeReq("job_1"));
        expect(res.status).toBe(200);
        expect(prismaMock.generationJob.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "job_1" },
                data: expect.objectContaining({
                    status: GenerationStatus.SUCCEEDED,
                    designId: "des_1",
                }),
            })
        );
    });

    it("resets to QUEUED and returns 500 on transient error", async () => {
        prismaMock.generationJob.findUnique.mockResolvedValue({
            id: "job_1",
            userId: "usr_1",
            prompt: "samurai cat",
            status: GenerationStatus.QUEUED,
            attemptCount: 0,
        } as never);
        prismaMock.generationJob.updateMany.mockResolvedValue({ count: 1 });
        mockRunGen.mockRejectedValue(new Error("Pollinations returned 503 Service Unavailable"));

        const res = await POST(makeReq("job_1"));
        expect(res.status).toBe(500);
        expect(prismaMock.generationJob.updateMany).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { id: "job_1", status: GenerationStatus.RUNNING },
                data: expect.objectContaining({ status: GenerationStatus.QUEUED }),
            })
        );
    });
});
