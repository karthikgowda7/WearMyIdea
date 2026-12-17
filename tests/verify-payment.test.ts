import crypto from "crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrderStatus } from "@prisma/client";
import { prismaMock } from "./mocks/prisma";

const { mockAuth, mockRzpFetch, mockEnqueue, mockCheckLimit } = vi.hoisted(() => ({
    mockAuth: vi.fn(),
    mockRzpFetch: vi.fn(),
    mockEnqueue: vi.fn(),
    mockCheckLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mockAuth }));
vi.mock("@/lib/razorpay", () => ({
    razorpay: { orders: { fetch: mockRzpFetch } },
}));
vi.mock("@/lib/qstash", () => ({ enqueueFulfillmentJob: mockEnqueue }));
vi.mock("@/lib/rateLimit", () => ({
    paymentLimiter: {},
    checkLimit: mockCheckLimit,
}));

import { POST } from "@/app/api/verify-payment/route";

function sign(orderId: string, paymentId: string) {
    return crypto
        .createHmac("sha256", "test_secret")
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
}

function makeReq(body: Record<string, unknown>) {
    return new Request("http://localhost/api/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

describe("POST /api/verify-payment", () => {
    beforeEach(() => {
        process.env.RAZORPAY_KEY_SECRET = "test_secret";
        mockAuth.mockResolvedValue({ userId: "clerk_1" });
        mockCheckLimit.mockResolvedValue({ ok: true, headers: {} });
        prismaMock.user.findUnique.mockResolvedValue({ id: "usr_1", clerkId: "clerk_1" } as never);
    });

    it("returns 400 on bad HMAC signature", async () => {
        const res = await POST(
            makeReq({
                razorpay_order_id: "rzp_ord_1",
                razorpay_payment_id: "pay_1",
                razorpay_signature: "bad_sig",
            })
        );
        expect(res.status).toBe(400);
    });

    it("rejects when Razorpay amount mismatches DB order amount", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            id: "ord_1",
            userId: "usr_1",
            amount: 499,
            status: OrderStatus.CREATED,
            razorpayOrderId: "rzp_ord_1",
        } as never);
        mockRzpFetch.mockResolvedValue({ amount: 100, status: "paid" });

        const res = await POST(
            makeReq({
                razorpay_order_id: "rzp_ord_1",
                razorpay_payment_id: "pay_1",
                razorpay_signature: sign("rzp_ord_1", "pay_1"),
            })
        );
        expect(res.status).toBe(400);
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("transitions CREATED->PAID and enqueues once on valid payment", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            id: "ord_1",
            userId: "usr_1",
            amount: 499,
            status: OrderStatus.CREATED,
            razorpayOrderId: "rzp_ord_1",
            fulfillmentError: null,
        } as never);
        mockRzpFetch.mockResolvedValue({ amount: 49900, status: "paid" });
        prismaMock.order.updateMany.mockResolvedValue({ count: 1 });

        const res = await POST(
            makeReq({
                razorpay_order_id: "rzp_ord_1",
                razorpay_payment_id: "pay_1",
                razorpay_signature: sign("rzp_ord_1", "pay_1"),
            })
        );
        expect(res.status).toBe(200);
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
        expect(mockEnqueue).toHaveBeenCalledWith("ord_1", "ord_1");
    });

    it("returns 200 without re-enqueuing on replay of already PAID order", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            id: "ord_1",
            userId: "usr_1",
            amount: 499,
            status: OrderStatus.PAID,
            razorpayOrderId: "rzp_ord_1",
            fulfillmentError: null,
        } as never);

        const res = await POST(
            makeReq({
                razorpay_order_id: "rzp_ord_1",
                razorpay_payment_id: "pay_1",
                razorpay_signature: sign("rzp_ord_1", "pay_1"),
            })
        );
        expect(res.status).toBe(200);
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("enqueues exactly once across two concurrent calls", async () => {
        prismaMock.order.findUnique.mockResolvedValue({
            id: "ord_1",
            userId: "usr_1",
            amount: 499,
            status: OrderStatus.CREATED,
            razorpayOrderId: "rzp_ord_1",
            fulfillmentError: null,
        } as never);
        mockRzpFetch.mockResolvedValue({ amount: 49900, status: "paid" });
        prismaMock.order.updateMany
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValueOnce({ count: 0 });

        const payload = {
            razorpay_order_id: "rzp_ord_1",
            razorpay_payment_id: "pay_1",
            razorpay_signature: sign("rzp_ord_1", "pay_1"),
        };

        const [r1, r2] = await Promise.all([
            POST(makeReq(payload)),
            POST(makeReq(payload)),
        ]);

        expect(r1.status).toBe(200);
        expect(r2.status).toBe(200);
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
    });
});
