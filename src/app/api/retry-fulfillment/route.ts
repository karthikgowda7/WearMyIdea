import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { transition } from "@/lib/orderState";
import { fulfillOrder } from "@/lib/orders";

const retrySchema = z.object({
    orderId: z.string().min(1, "orderId is required"),
});

/**
 * POST /api/retry-fulfillment
 *
 * Retries Printrove fulfillment for a `FULFILLMENT_FAILED` order.
 *
 * Guards:
 * - Auth + DB user ownership check (`order.userId === dbUser.id`).
 * - Rejects already-fulfilled orders (`printroveOrderId` set) with 409.
 * - Atomically claims the retry via `transition(id, FULFILLMENT_FAILED, PROCESSING)`
 *   to prevent concurrent double-click duplicate orders (returns 409 if lost).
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

        // Atomic claim prevents concurrent double-clicks from placing duplicate Printrove orders
        const claimed = await transition(
            order.id,
            OrderStatus.FULFILLMENT_FAILED,
            OrderStatus.PROCESSING
        );

        if (!claimed) {
            return NextResponse.json(
                { error: "Retry already in progress or order already processed." },
                { status: 409 }
            );
        }

        const result = await fulfillOrder(order.id, OrderStatus.PROCESSING);

        if (result.status === OrderStatus.FULFILLMENT_FAILED) {
            return NextResponse.json(
                {
                    success: false,
                    error: result.fulfillmentError,
                },
                { status: 502 }
            );
        }

        return NextResponse.json({
            success: true,
            message: "Fulfillment retried successfully!",
            printroveOrderId: result.printroveOrderId,
        });
    } catch (error) {
        console.error("[retry-fulfillment]", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
