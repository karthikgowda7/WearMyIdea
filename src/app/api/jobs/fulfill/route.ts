import { NextResponse } from "next/server";
import { Receiver } from "@upstash/qstash";
import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { transition } from "@/lib/orderState";
import { fulfillOrder } from "@/lib/orders";
import { getRequestId, log } from "@/lib/logger";

const fulfillJobSchema = z.object({
    orderId: z.string().min(1),
});

function getReceiver(): Receiver {
    const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
    const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
    if (!currentSigningKey || !nextSigningKey) {
        throw new Error("QStash signing keys are not configured");
    }
    return new Receiver({ currentSigningKey, nextSigningKey });
}

/**
 * POST /api/jobs/fulfill
 *
 * QStash worker endpoint (public in middleware, verified via `Upstash-Signature`).
 *
 * - Idempotent: if the order already has `printroveOrderId` (or is SHIPPED/DELIVERED),
 *   returns 200 without creating a duplicate Printrove order.
 * - Claims work atomically via `transition(PAID -> PROCESSING)` while incrementing
 *   `attemptCount` and setting `lastAttemptAt`.
 * - Returns 500 on transient errors (5xx / 429 / network / timeout) so QStash retries.
 * - Returns 200 on permanent 4xx errors after marking `FULFILLMENT_FAILED`.
 */
export async function POST(req: Request) {
    const requestId = getRequestId(req);
    const start = Date.now();
    try {
        const signature = req.headers.get("upstash-signature");
        if (!signature) {
            return NextResponse.json(
                { error: "Missing Upstash-Signature header" },
                { status: 401 }
            );
        }

        const rawBody = await req.text();
        const receiver = getReceiver();
        const isValid = await receiver.verify({
            signature,
            body: rawBody,
        });

        if (!isValid) {
            return NextResponse.json(
                { error: "Invalid QStash signature" },
                { status: 401 }
            );
        }

        const parsed = fulfillJobSchema.safeParse(JSON.parse(rawBody));
        if (!parsed.success) {
            return NextResponse.json(
                { error: "Invalid job payload" },
                { status: 400 }
            );
        }

        const { orderId } = parsed.data;

        const existing = await prisma.order.findUnique({
            where: { id: orderId },
        });

        if (!existing) {
            return NextResponse.json({ ok: true, skipped: "order_not_found" });
        }

        if (
            existing.printroveOrderId ||
            existing.status === OrderStatus.SHIPPED ||
            existing.status === OrderStatus.DELIVERED
        ) {
            return NextResponse.json({
                ok: true,
                alreadyFulfilled: true,
                printroveOrderId: existing.printroveOrderId,
            });
        }

        if (existing.status === OrderStatus.FULFILLMENT_FAILED) {
            return NextResponse.json({ ok: true, skipped: "already_failed" });
        }

        // Atomically claim the order and record attempt telemetry
        const claimed = await transition(
            orderId,
            OrderStatus.PAID,
            OrderStatus.PROCESSING,
            {
                attemptCount: { increment: 1 },
                lastAttemptAt: new Date(),
            }
        );

        if (!claimed) {
            // Either another attempt is currently in-flight or status changed concurrently
            return NextResponse.json(
                { error: "Order could not be claimed from PAID state" },
                { status: 500 }
            );
        }

        const result = await fulfillOrder(orderId);
        const attempt = existing.attemptCount + 1;

        if (result.outcome === "transient_failure") {
            log("warn", "fulfill.transient_failure", {
                requestId,
                orderId,
                from: "PROCESSING",
                to: "PAID",
                attempt,
                durationMs: Date.now() - start,
                errorClass: "transient",
                error: result.fulfillmentError,
            });
            // Return 500 so QStash retries with exponential backoff
            return NextResponse.json(
                { error: result.fulfillmentError },
                { status: 500, headers: { "X-Request-Id": requestId } }
            );
        }

        log("info", "fulfill.completed", {
            requestId,
            orderId,
            from: "PAID",
            to: result.status,
            attempt,
            durationMs: Date.now() - start,
            errorClass: result.outcome === "permanent_failure" ? "permanent" : undefined,
        });

        // Both "fulfilled" and "permanent_failure" return 200 so QStash stops retrying
        return NextResponse.json(
            {
                ok: true,
                outcome: result.outcome,
                printroveOrderId: result.printroveOrderId,
            },
            { headers: { "X-Request-Id": requestId } }
        );
    } catch (error) {
        log("error", "fulfill.worker_error", {
            requestId,
            durationMs: Date.now() - start,
            errorClass: "transient",
            error: error instanceof Error ? error.message : String(error),
        });
        return NextResponse.json(
            { error: "Worker execution failed" },
            { status: 500, headers: { "X-Request-Id": requestId } }
        );
    }
}
