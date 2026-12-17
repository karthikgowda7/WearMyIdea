import crypto from "crypto";
import { NextResponse } from "next/server";
import { markOrderPaid } from "@/lib/orders";
import { enqueueFulfillmentJob } from "@/lib/qstash";

/**
 * Verifies the `X-Razorpay-Signature` header against the raw request body
 * using `RAZORPAY_WEBHOOK_SECRET` and constant-time comparison.
 */
function verifyWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
    const expectedHex = crypto
        .createHmac("sha256", secret)
        .update(rawBody)
        .digest("hex");

    const expectedBuf = Buffer.from(expectedHex, "utf8");
    const actualBuf = Buffer.from(signature, "utf8");

    return (
        expectedBuf.length === actualBuf.length &&
        crypto.timingSafeEqual(expectedBuf, actualBuf)
    );
}

/**
 * POST /api/webhooks/razorpay
 *
 * Public backup path for Razorpay `payment.captured` / `order.paid` events.
 * Marks the order PAID atomically and enqueues the fulfillment job onto QStash.
 */
export async function POST(req: Request) {
    try {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!secret) {
            console.error("[razorpay-webhook] RAZORPAY_WEBHOOK_SECRET is not set");
            return NextResponse.json(
                { error: "Webhook secret not configured" },
                { status: 500 }
            );
        }

        const signature = req.headers.get("x-razorpay-signature");
        if (!signature) {
            return NextResponse.json(
                { error: "Missing X-Razorpay-Signature header" },
                { status: 400 }
            );
        }

        const rawBody = await req.text();

        if (!verifyWebhookSignature(rawBody, signature, secret)) {
            return NextResponse.json(
                { error: "Invalid webhook signature" },
                { status: 400 }
            );
        }

        const event = JSON.parse(rawBody);
        const eventType: string | undefined = event?.event;

        if (eventType !== "payment.captured" && eventType !== "order.paid") {
            return NextResponse.json({ received: true });
        }

        const paymentEntity = event?.payload?.payment?.entity;
        const orderEntity = event?.payload?.order?.entity;

        const razorpayOrderId: string | undefined =
            paymentEntity?.order_id ?? orderEntity?.id;
        const razorpayPaymentId: string | undefined = paymentEntity?.id;

        if (!razorpayOrderId || !razorpayPaymentId) {
            return NextResponse.json({ received: true });
        }

        const paidResult = await markOrderPaid({
            razorpayOrderId,
            razorpayPaymentId,
        });

        // Only the caller that wins CREATED -> PAID enqueues the job
        if (paidResult.found && paidResult.transitioned) {
            try {
                await enqueueFulfillmentJob(paidResult.order.id, paidResult.order.id);
            } catch (enqueueErr) {
                console.error("[razorpay-webhook] QStash enqueue failed:", enqueueErr);
            }
        }

        return NextResponse.json({ received: true });
    } catch (error) {
        console.error("[razorpay-webhook]", error);
        return NextResponse.json(
            { error: "Webhook processing failed" },
            { status: 500 }
        );
    }
}
