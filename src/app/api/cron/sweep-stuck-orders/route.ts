import { NextResponse } from "next/server";
import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { enqueueFulfillmentJob } from "@/lib/qstash";

/**
 * GET /api/cron/sweep-stuck-orders
 *
 * Vercel Cron safety net (every 15 minutes) protected by `CRON_SECRET`.
 * Finds orders stuck in `PAID` for more than 10 minutes (e.g. if the process
 * crashed between marking `PAID` and publishing to QStash) and re-enqueues them
 * using `orderId` as the QStash deduplication ID.
 */
export async function GET(req: Request) {
    try {
        const cronSecret = process.env.CRON_SECRET;
        if (!cronSecret) {
            return NextResponse.json(
                { error: "CRON_SECRET is not configured" },
                { status: 500 }
            );
        }

        const authHeader = req.headers.get("authorization");
        const headerSecret = req.headers.get("x-cron-secret");
        const isAuthorized =
            authHeader === `Bearer ${cronSecret}` || headerSecret === cronSecret;

        if (!isAuthorized) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

        const stuckOrders = await prisma.order.findMany({
            where: {
                status: OrderStatus.PAID,
                printroveOrderId: null,
                OR: [
                    { paidAt: { lt: tenMinutesAgo } },
                    { paidAt: null, createdAt: { lt: tenMinutesAgo } },
                ],
            },
            select: { id: true },
        });

        let enqueued = 0;
        for (const order of stuckOrders) {
            try {
                await enqueueFulfillmentJob(order.id, order.id);
                enqueued++;
            } catch (err) {
                console.error(`[sweep-stuck-orders] Failed to enqueue ${order.id}:`, err);
            }
        }

        return NextResponse.json({
            ok: true,
            found: stuckOrders.length,
            enqueued,
        });
    } catch (error) {
        console.error("[sweep-stuck-orders]", error);
        return NextResponse.json(
            { error: "Sweeper failed" },
            { status: 500 }
        );
    }
}
