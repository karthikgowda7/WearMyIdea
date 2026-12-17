import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { transition } from "@/lib/orderState";
import { enqueueFulfillmentJob } from "@/lib/qstash";

const retrySchema = z.object({
    orderId: z.string().min(1, "orderId is required"),
});

/**
 * POST /api/retry-fulfillment
 *
 * Retries Printrove fulfillment for a `FULFILLMENT_FAILED` order by claiming
 * `FULFILLMENT_FAILED -> PAID` atomically and enqueueing a QStash job
 * (dedup ID = `${orderId}-retry-${attemptCount}`).
 */
export async function POST(req: Request) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const body = await req.json();
        const parsed = retrySchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { error: "orderId is required", details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const { orderId } = parsed.data;

        const dbUser = await prisma.user.findUnique({
            where: { clerkId: userId },
        });
        if (!dbUser) {
            return NextResponse.json({ error: "User not found" }, { status: 404 });
        }

        const order = await prisma.order.findUnique({
            where: { id: orderId },
        });

        if (!order) {
            return NextResponse.json({ error: "Order not found" }, { status: 404 });
        }

        if (order.userId !== dbUser.id) {
            return NextResponse.json(
                { error: "Forbidden — you can only retry your own orders" },
                { status: 403 }
            );
        }

        if (order.printroveOrderId) {
            return NextResponse.json(
                {
                    error: `This order has already been fulfilled (Printrove Order: ${order.printroveOrderId}). Cannot retry.`,
                },
                { status: 409 }
            );
        }

        if (order.status !== OrderStatus.FULFILLMENT_FAILED) {
            return NextResponse.json(
                {
                    error: `Cannot retry — order status is "${order.status}", expected "FULFILLMENT_FAILED".`,
                },
                { status: 400 }
            );
        }

        // Atomic claim prevents concurrent double-clicks from enqueueing duplicate retries
        const claimed = await transition(
            order.id,
            OrderStatus.FULFILLMENT_FAILED,
            OrderStatus.PAID,
            {
                fulfillmentError: null,
                paidAt: new Date(),
            }
        );

        if (!claimed) {
            return NextResponse.json(
                { error: "Retry already in progress or order already processed." },
                { status: 409 }
            );
        }

        await enqueueFulfillmentJob(order.id, `${order.id}-retry-${order.attemptCount}`);

        return NextResponse.json({
            success: true,
            message: "Fulfillment retry queued! Your order will be processed shortly.",
        });
    } catch (error) {
        console.error("[retry-fulfillment]", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
