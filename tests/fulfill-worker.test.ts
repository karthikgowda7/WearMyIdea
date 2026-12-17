import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrderStatus } from "@prisma/client";
import { prismaMock } from "./mocks/prisma";

const { mockVerify, mockGetToken, mockUpload, mockCreateOrder } = vi.hoisted(() => ({
    mockVerify: vi.fn(),
    mockGetToken: vi.fn(),
    mockUpload: vi.fn(),
    mockCreateOrder: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@upstash/qstash", () => ({
    Receiver: vi.fn().mockImplementation(() => ({ verify: mockVerify })),
}));
vi.mock("@/lib/printrove", async () => {
    const actual = await vi.importActual<typeof import("@/lib/printrove")>("@/lib/printrove");
    return {
        ...actual,
        getPrintroveToken: mockGetToken,
        uploadDesignFromUrl: mockUpload,
        createPrintroveOrder: mockCreateOrder,
    };
});

import { PrintroveApiError } from "@/lib/printrove";
import { POST } from "@/app/api/jobs/fulfill/route";

function makeReq(orderId: string) {
    return new Request("http://localhost/api/jobs/fulfill", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "upstash-signature": "sig_ok",
        },
        body: JSON.stringify({ orderId }),
    });
}

const baseOrder = {
    id: "ord_1",
    status: OrderStatus.PAID,
    variantId: 265,
    amount: 499,
    attemptCount: 0,
    printroveOrderId: null,
    printroveDesignId: null,
    printroveFrontDesignId: null,
    printroveBackDesignId: null,
    frontDimensions: { width: 4680, height: 5880, top: 0, left: 0 },
    backDimensions: null,
    customerName: "Jane",
    phone: "9876543210",
    addressLine1: "123 St",
    city: "BLR",
    state: "KA",
    pincode: "560001",
    design: { imageUrl: "https://cdn.example.com/a.png", prompt: "cat" },
};

describe("POST /api/jobs/fulfill", () => {
    beforeEach(() => {
        process.env.QSTASH_CURRENT_SIGNING_KEY = "k1";
        process.env.QSTASH_NEXT_SIGNING_KEY = "k2";
        mockVerify.mockResolvedValue(true);
        mockGetToken.mockResolvedValue("pt_tok");
        mockUpload.mockResolvedValue({ id: 99, name: "d" });
        prismaMock.order.updateMany.mockResolvedValue({ count: 1 });
    });

    it("resets to PAID and returns 500 on transient 5xx error", async () => {
        prismaMock.order.findUnique.mockResolvedValue(baseOrder as never);
        mockCreateOrder.mockRejectedValue(new PrintroveApiError("Upstream 503", 503));

        const res = await POST(makeReq("ord_1"));
        expect(res.status).toBe(500);
        expect(prismaMock.order.updateMany).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { id: "ord_1", status: OrderStatus.PROCESSING },
                data: expect.objectContaining({ status: OrderStatus.PAID }),
            })
        );
    });

    it("marks FULFILLMENT_FAILED and returns 200 on permanent 4xx error", async () => {
        prismaMock.order.findUnique.mockResolvedValue(baseOrder as never);
        mockCreateOrder.mockRejectedValue(new PrintroveApiError("Bad pincode", 422));

        const res = await POST(makeReq("ord_1"));
        expect(res.status).toBe(200);
        expect(prismaMock.order.updateMany).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { id: "ord_1", status: OrderStatus.PROCESSING },
                data: expect.objectContaining({ status: OrderStatus.FULFILLMENT_FAILED }),
            })
        );
    });

    it("returns 200 without calling Printrove when printroveOrderId already exists", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            ...baseOrder,
            status: OrderStatus.PROCESSING,
            printroveOrderId: "PR_123",
        } as never);

        const res = await POST(makeReq("ord_1"));
        expect(res.status).toBe(200);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });
});
