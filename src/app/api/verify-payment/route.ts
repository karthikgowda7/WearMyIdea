import crypto from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { razorpay } from "@/lib/razorpay";
import { markOrderPaid } from "@/lib/orders";
import { enqueueFulfillmentJob } from "@/lib/qstash";
import { paymentLimiter, checkLimit } from "@/lib/rateLimit";
import { getRequestId, log } from "@/lib/logger";

const verifyPaymentSchema = z.object({
    razorpay_order_id: z.string().min(1),
    razorpay_payment_id: z.string().min(1),
    razorpay_signature: z.string().min(1),
});

/**
 * Constant-time HMAC-SHA256 verification for Razorpay Checkout callbacks.
 */
function verifyRazorpaySignature(
    orderId: string,
    paymentId: string,
    signature: string
): boolean {
    const expectedHex = crypto
        .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");

    const expectedBuf = Buffer.from(expectedHex, "utf8");
    const actualBuf = Buffer.from(signature, "utf8");

    return (
        expectedBuf.length === actualBuf.length &&
        crypto.timingSafeEqual(expectedBuf, actualBuf)
    );
}

/**
 * POST /api/verify-payment
 *
 * 1. Authenticates caller and validates payload with Zod.
 * 2. Verifies HMAC-SHA256 signature using `crypto.timingSafeEqual`.
 * 3. Loads the existing `Order` and checks ownership.
 * 4. If already `PAID` or later, returns 200 idempotently.
 * 5. Fetches the Razorpay order to confirm amount and status match our DB row.
 * 6. Atomically transitions `CREATED -> PAID`; only the winning caller
 *    enqueues a Printrove fulfillment job onto QStash and returns 200 immediately.
 */
export async function POST(req: Request) {
    const requestId = getRequestId(req);
    const start = Date.now();
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const limit = await checkLimit(paymentLimiter, userId);
        if (!limit.ok) {
            return NextResponse.json(
                { success: false, error: "Too many requests" },
                { status: 429, headers: limit.headers }
            );
        }

        const body = await req.json();
        const parsed = verifyPaymentSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: "Invalid payment verification payload" },
                { status: 400 }
            );
        }

        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
            parsed.data;

        if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
            return NextResponse.json(
                { success: false, error: "Invalid signature" },
                { status: 400 }
            );
        }

        const dbUser = await prisma.user.findUnique({
            where: { clerkId: userId },
        });
        if (!dbUser) {
            return NextResponse.json({ error: "User not found" }, { status: 404 });
        }

        const existing = await prisma.order.findUnique({
            where: { razorpayOrderId: razorpay_order_id },
        });

        if (!existing) {
            return NextResponse.json(
                { success: false, error: "Order not found" },
                { status: 404 }
            );
        }

        if (existing.userId !== dbUser.id) {
            return NextResponse.json(
                { success: false, error: "Forbidden" },
                { status: 403 }
            );
        }

        // Idempotent replay: already paid (e.g. via webhook or previous request)
        if (existing.status !== OrderStatus.CREATED) {
            return NextResponse.json({
                success: true,
                order: {
                    id: existing.id,
                    status: existing.status,
                },
                fulfillmentError: existing.fulfillmentError,
            });
        }

        // Confirm directly with Razorpay that the order is paid and amount matches
        const rzpOrder = await razorpay.orders.fetch(razorpay_order_id);
        if (rzpOrder.amount !== existing.amount * 100 || rzpOrder.status !== "paid") {
            return NextResponse.json(
                { success: false, error: "Razorpay order status or amount mismatch" },
                { status: 400 }
            );
        }

        const paidResult = await markOrderPaid({
            razorpayOrderId: razorpay_order_id,
            razorpayPaymentId: razorpay_payment_id,
        });

        if (!paidResult.found) {
            return NextResponse.json(
                { success: false, error: "Order not found" },
                { status: 404 }
            );
        }

        if (paidResult.transitioned) {
            log("info", "order.paid", {
                requestId,
                orderId: paidResult.order.id,
                from: "CREATED",
                to: "PAID",
                durationMs: Date.now() - start,
            });
            // Enqueue asynchronously onto QStash (dedup ID = order.id).
            // If enqueueing fails here, the stuck-order sweeper cron recovers it.
            try {
                await enqueueFulfillmentJob(paidResult.order.id, paidResult.order.id);
            } catch (enqueueErr) {
                log("error", "order.enqueue_failed", {
                    requestId,
                    orderId: paidResult.order.id,
                    errorClass: "transient",
                    error: enqueueErr instanceof Error ? enqueueErr.message : String(enqueueErr),
                });
            }
        }

        return NextResponse.json(
            {
                success: true,
                order: {
                    id: paidResult.order.id,
                    status: paidResult.order.status,
                },
                fulfillmentError: paidResult.order.fulfillmentError ?? null,
            },
            { headers: { "X-Request-Id": requestId } }
        );
    } catch (error) {
        log("error", "verify_payment.error", {
            requestId,
            durationMs: Date.now() - start,
            errorClass: "transient",
            error: error instanceof Error ? error.message : String(error),
        });
        return NextResponse.json(
            { success: false },
            { status: 500, headers: { "X-Request-Id": requestId } }
        );
    }
}
