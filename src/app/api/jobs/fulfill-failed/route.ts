import { NextResponse } from "next/server";
import { Receiver } from "@upstash/qstash";
import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { transition } from "@/lib/orderState";

function getReceiver(): Receiver {
    const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
    const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
    if (!currentSigningKey || !nextSigningKey) {
        throw new Error("QStash signing keys are not configured");
    }
    return new Receiver({ currentSigningKey, nextSigningKey });
}

/**
 * Extracts `{ orderId }` and the final failure reason from QStash's
 * `failureCallback` payload (`sourceBody` is base64-encoded original JSON).
 */
function parseFailureCallback(rawBody: string): {
    orderId: string | null;
    finalError: string;
} {
    try {
        const payload = JSON.parse(rawBody);
        let orderId: string | null = null;

        if (typeof payload?.sourceBody === "string") {
            const decoded = Buffer.from(payload.sourceBody, "base64").toString("utf8");
            const sourceJson = JSON.parse(decoded);
            orderId = typeof sourceJson?.orderId === "string" ? sourceJson.orderId : null;
        } else if (typeof payload?.orderId === "string") {
            orderId = payload.orderId;
        }

        let responseDetail = "";
        if (typeof payload?.body === "string" && payload.body.length > 0) {
            try {
                responseDetail = Buffer.from(payload.body, "base64").toString("utf8");
            } catch {
                responseDetail = payload.body;
            }
        }

        const statusPrefix = payload?.status ? `HTTP ${payload.status}: ` : "";
        const finalError =
            `${statusPrefix}${responseDetail}`.trim() ||
            "Fulfillment failed after maximum QStash retries.";

        return { orderId, finalError };
    } catch {
        return {
            orderId: null,
            finalError: "Fulfillment failed after maximum QStash retries.",
        };
    }
}

/**
 * POST /api/jobs/fulfill-failed
 *
 * Dead-Letter Queue (DLQ) handler invoked by QStash `failureCallback` when
 * all retries for `/api/jobs/fulfill` are exhausted. Marks the order
 * `FULFILLMENT_FAILED` with the final error.
 */
export async function POST(req: Request) {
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

        const { orderId, finalError } = parseFailureCallback(rawBody);
        if (!orderId) {
            return NextResponse.json({ received: true, skipped: "no_order_id" });
        }

        const order = await prisma.order.findUnique({
            where: { id: orderId },
        });

        if (!order || order.printroveOrderId) {
            return NextResponse.json({ received: true, skipped: "already_fulfilled" });
        }

        if (order.status === OrderStatus.PAID) {
            await transition(order.id, OrderStatus.PAID, OrderStatus.FULFILLMENT_FAILED, {
                fulfillmentError: finalError,
            });
        } else if (order.status === OrderStatus.PROCESSING) {
            await transition(order.id, OrderStatus.PROCESSING, OrderStatus.FULFILLMENT_FAILED, {
                fulfillmentError: finalError,
            });
        }

        return NextResponse.json({ received: true, orderId });
    } catch (error) {
        console.error("[jobs/fulfill-failed]", error);
        return NextResponse.json(
            { error: "DLQ handler failed" },
            { status: 500 }
        );
    }
}
