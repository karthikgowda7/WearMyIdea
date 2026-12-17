import { NextResponse } from "next/server";
import { GenerationStatus, OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { enqueueFulfillmentJob, enqueueGenerationJob } from "@/lib/qstash";
import { getRequestId, log } from "@/lib/logger";

/**
 * GET /api/cron/sweep-stuck-orders
 *
 * Vercel Cron safety net (On Hobby this runs daily; on Pro it would run every 15 min.) protected by `CRON_SECRET`.
 * Finds orders stuck in `PAID` for more than 10 minutes (e.g. if the process
 * crashed between marking `PAID` and publishing to QStash) and re-enqueues them
 * using `orderId` as the QStash deduplication ID.
 */
export async function GET(req: Request) {
    const requestId = getRequestId(req);
    const start = Date.now();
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

        // Lease / visibility timeout: recover GenerationJobs stuck in RUNNING > 5 min.
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
        const stuckJobs = await prisma.generationJob.findMany({
            where: {
                status: GenerationStatus.RUNNING,
                startedAt: { lt: fiveMinutesAgo },
            },
            select: { id: true, attemptCount: true },
        });

        let jobsRequeued = 0;
        let jobsFailed = 0;
        for (const job of stuckJobs) {
            try {
                if (job.attemptCount >= 3) {
                    await prisma.generationJob.updateMany({
                        where: { id: job.id, status: GenerationStatus.RUNNING },
                        data: {
                            status: GenerationStatus.FAILED,
                            error: "timed out",
                            finishedAt: new Date(),
                        },
                    });
                    jobsFailed++;
                } else {
                    const reset = await prisma.generationJob.updateMany({
                        where: { id: job.id, status: GenerationStatus.RUNNING },
                        data: { status: GenerationStatus.QUEUED },
                    });
                    if (reset.count === 1) {
                        await enqueueGenerationJob(
                            job.id,
                            `${job.id}-sweep-${job.attemptCount}`
                        );
                        jobsRequeued++;
                    }
                }
            } catch (err) {
                console.error(`[sweep-stuck-orders] Failed to recover job ${job.id}:`, err);
            }
        }

        log("info", "sweeper.completed", {
            requestId,
            ordersFound: stuckOrders.length,
            ordersEnqueued: enqueued,
            jobsFound: stuckJobs.length,
            jobsRequeued,
            jobsFailed,
            durationMs: Date.now() - start,
        });

        return NextResponse.json(
            {
                ok: true,
                found: stuckOrders.length,
                enqueued,
                stuckJobsFound: stuckJobs.length,
                jobsRequeued,
                jobsFailed,
            },
            { headers: { "X-Request-Id": requestId } }
        );
    } catch (error) {
        log("error", "sweeper.error", {
            requestId,
            durationMs: Date.now() - start,
            errorClass: "transient",
            error: error instanceof Error ? error.message : String(error),
        });
        return NextResponse.json(
            { error: "Sweeper failed" },
            { status: 500, headers: { "X-Request-Id": requestId } }
        );
    }
}
