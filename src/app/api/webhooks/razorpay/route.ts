import crypto from "crypto";
import { NextResponse } from "next/server";
import { markOrderPaid } from "@/lib/orders";
import { enqueueFulfillmentJob } from "@/lib/qstash";
import { getRequestId, log } from "@/lib/logger";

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
    const requestId = getRequestId(req);
    const start = Date.now();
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
            log("info", "webhook.order_paid", {
                requestId,
                orderId: paidResult.order.id,
                from: "CREATED",
                to: "PAID",
                durationMs: Date.now() - start,
            });
            try {
                await enqueueFulfillmentJob(paidResult.order.id, paidResult.order.id);
            } catch (enqueueErr) {
                log("error", "webhook.enqueue_failed", {
                    requestId,
                    orderId: paidResult.order.id,
                    errorClass: "transient",
                    error: enqueueErr instanceof Error ? enqueueErr.message : String(enqueueErr),
                });
            }
        }

        return NextResponse.json(
            { received: true },
            { headers: { "X-Request-Id": requestId } }
        );
    } catch (error) {
        log("error", "webhook.error", {
            requestId,
            durationMs: Date.now() - start,
            errorClass: "transient",
            error: error instanceof Error ? error.message : String(error),
        });
        return NextResponse.json(
            { error: "Webhook processing failed" },
            { status: 500, headers: { "X-Request-Id": requestId } }
        );
    }
}
