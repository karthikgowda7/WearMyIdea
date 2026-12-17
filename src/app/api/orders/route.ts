import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { transition, ALLOWED_TRANSITIONS } from "@/lib/orderState";
import { getPrintroveToken, getPrintroveOrderDetails } from "@/lib/printrove";

/**
 * GET /api/orders
 * Fetches all order history for the currently authenticated user,
 * including design thumbnail and prompt details.
 * Also syncs live status & tracking details from Printrove.
 */
export async function GET() {
    try {
        const { userId } = await auth();

        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const dbUser = await prisma.user.findUnique({
            where: { clerkId: userId },
        });

        if (!dbUser) {
            return NextResponse.json([]);
        }

        const orders = await prisma.order.findMany({
            where: {
                userId: dbUser.id,
            },
            include: {
                design: {
                    select: {
                        prompt: true,
                        imageUrl: true,
                    },
                },
                frontDesign: {
                    select: {
                        prompt: true,
                        imageUrl: true,
                    },
                },
                backDesign: {
                    select: {
                        prompt: true,
                        imageUrl: true,
                    },
                },
            },
            orderBy: {
                createdAt: "desc",
            },
        });

        // Sync live Printrove status for active orders
        try {
            const activeOrders = orders.filter(
                (o) =>
                    o.printroveOrderId &&
                    o.status !== OrderStatus.DELIVERED &&
                    o.status !== OrderStatus.FULFILLMENT_FAILED &&
                    o.status !== OrderStatus.CREATED
            );

            if (activeOrders.length > 0) {
                const token = await getPrintroveToken();

                for (const order of activeOrders) {
                    if (!order.printroveOrderId) continue;
                    const pOrder = await getPrintroveOrderDetails(
                        token,
                        order.printroveOrderId
                    );
                    if (pOrder) {
                        const rawStatus = (
                            pOrder.status ||
                            pOrder.state ||
                            ""
                        )
                            .toString()
                            .toUpperCase();
                        const trackingNum =
                            pOrder.tracking_number ||
                            pOrder.awb_number ||
                            pOrder.tracking_code ||
                            null;

                        let newStatus: OrderStatus = order.status;
                        if (rawStatus.includes("DELIVER")) {
                            newStatus = OrderStatus.DELIVERED;
                        } else if (
                            rawStatus.includes("SHIP") ||
                            rawStatus.includes("DISPATCH") ||
                            trackingNum
                        ) {
                            newStatus = OrderStatus.SHIPPED;
                        } else if (
                            rawStatus.includes("PROCESS") ||
                            rawStatus.includes("PRINT") ||
                            rawStatus.includes("ACCEPTED")
                        ) {
                            newStatus = OrderStatus.PROCESSING;
                        }

                        const canTransition =
                            newStatus !== order.status &&
                            ALLOWED_TRANSITIONS[order.status].includes(newStatus);

                        if (canTransition) {
                            const updated = await transition(
                                order.id,
                                order.status,
                                newStatus,
                                {
                                    printroveStatus: rawStatus || newStatus,
                                    trackingNumber: trackingNum || order.trackingNumber,
                                }
                            );
                            if (updated) {
                                order.status = newStatus;
                                order.printroveStatus = rawStatus || newStatus;
                                if (trackingNum) order.trackingNumber = trackingNum;
                            }
                        } else if (trackingNum && trackingNum !== order.trackingNumber) {
                            await prisma.order.update({
                                where: { id: order.id },
                                data: {
                                    printroveStatus: rawStatus || order.status,
                                    trackingNumber: trackingNum,
                                },
                            });
                            order.printroveStatus = rawStatus || order.status;
                            order.trackingNumber = trackingNum;
                        }
                    }
                }
            }
        } catch (syncErr) {
            console.error("[Orders Sync Error]", syncErr);
        }

        return NextResponse.json(orders);
    } catch (error) {
        console.error("[ORDERS_GET]", error);
        return NextResponse.json(
            { error: "Failed to fetch orders" },
            { status: 500 }
        );
    }
}
