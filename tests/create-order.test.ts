import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "./mocks/prisma";

const { mockAuth, mockRzpCreate, mockCheckLimit } = vi.hoisted(() => ({
    mockAuth: vi.fn(),
    mockRzpCreate: vi.fn(),
    mockCheckLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mockAuth }));
vi.mock("@/lib/razorpay", () => ({
    razorpay: { orders: { create: mockRzpCreate } },
}));
vi.mock("@/lib/rateLimit", () => ({
    paymentLimiter: {},
    checkLimit: mockCheckLimit,
}));

import { POST } from "@/app/api/create-order/route";

function makeReq(body: Record<string, unknown>) {
    return new Request("http://localhost/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

const basePayload = {
    designId: "des_1",
    color: "White",
    size: "M",
    frontPlacement: {
        enabled: true,
        dimensions: { width: 4680, height: 5880, top: 0, left: 0 },
    },
    backPlacement: null,
    shipping: {
        customerName: "Jane",
        phone: "9876543210",
        addressLine1: "123 St",
        city: "BLR",
        state: "KA",
        pincode: "560001",
    },
};

describe("POST /api/create-order", () => {
    beforeEach(() => {
        mockAuth.mockResolvedValue({ userId: "clerk_1" });
        mockCheckLimit.mockResolvedValue({ ok: true, headers: {} });
        prismaMock.user.findUnique.mockResolvedValue({ id: "usr_1", clerkId: "clerk_1" } as never);
    });

    it("ignores client amount:1 and creates Razorpay order with server price 49900 paise", async () => {
        prismaMock.design.findMany.mockResolvedValue([{ id: "des_1", userId: "usr_1" }] as never);
        mockRzpCreate.mockResolvedValue({ id: "rzp_ord_1", amount: 49900, currency: "INR" });
        prismaMock.order.create.mockResolvedValue({ id: "ord_1" } as never);

        const res = await POST(makeReq({ ...basePayload, amount: 1 }));
        expect(res.status).toBe(200);
        expect(mockRzpCreate).toHaveBeenCalledWith(
            expect.objectContaining({ amount: 49900, currency: "INR" })
        );
    });

    it("returns 403 when design is not owned by the caller", async () => {
        prismaMock.design.findMany.mockResolvedValue([{ id: "des_1", userId: "usr_other" }] as never);

        const res = await POST(makeReq(basePayload));
        expect(res.status).toBe(403);
        expect(mockRzpCreate).not.toHaveBeenCalled();
    });
});
