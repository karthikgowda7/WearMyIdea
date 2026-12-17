import { NextResponse } from "next/server";
import { Receiver } from "@upstash/qstash";
import { GenerationStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
    runDesignGeneration,
    isTransientGenerationError,
} from "@/lib/generation";
import { getRequestId, log } from "@/lib/logger";

// Allow up to 60s for Gemini prompt rewrite + Pollinations image fetch + Cloudinary upload.
// Running inside QStash decouples this long-running work from the user's HTTP request;
// on Vercel Pro this can be raised further (e.g. 300), while Hobby caps at 60s.
export const maxDuration = 60;

const generateJobSchema = z.object({
    jobId: z.string().min(1),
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
 * POST /api/jobs/generate
 *
 * QStash worker endpoint (public in middleware, verified via `Upstash-Signature`).
 * Atomically claims `QUEUED -> RUNNING`, runs Gemini + Pollinations + Cloudinary,
 * and updates `GenerationJob` to `SUCCEEDED` (or resets to `QUEUED` on transient
 * errors so QStash retries, or marks `FAILED` on permanent 4xx errors).
 */
export async function POST(req: Request) {
    const requestId = getRequestId(req);
    const start = Date.now();
    let jobId: string | null = null;
    let attempt = 0;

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

        const parsed = generateJobSchema.safeParse(JSON.parse(rawBody));
        if (!parsed.success) {
            return NextResponse.json(
                { error: "Invalid job payload" },
                { status: 400 }
            );
        }

        jobId = parsed.data.jobId;

        const existing = await prisma.generationJob.findUnique({
            where: { id: jobId },
        });

        if (!existing) {
            return NextResponse.json({ ok: true, skipped: "job_not_found" });
        }

        if (existing.status === GenerationStatus.SUCCEEDED) {
            return NextResponse.json({
                ok: true,
                alreadySucceeded: true,
                designId: existing.designId,
            });
        }

        if (existing.status === GenerationStatus.FAILED) {
            return NextResponse.json({ ok: true, skipped: "already_failed" });
        }

        // Atomic claim prevents duplicate concurrent execution
        const claimed = await prisma.generationJob.updateMany({
            where: {
                id: jobId,
                status: GenerationStatus.QUEUED,
            },
            data: {
                status: GenerationStatus.RUNNING,
                attemptCount: { increment: 1 },
                startedAt: new Date(),
            },
        });

        if (claimed.count !== 1) {
            return NextResponse.json(
                { error: "Generation job is already running" },
                { status: 500, headers: { "X-Request-Id": requestId } }
            );
        }

        attempt = existing.attemptCount + 1;

        const { design, provider } = await runDesignGeneration(
            existing.userId,
            existing.prompt
        );

        await prisma.generationJob.update({
            where: { id: jobId },
            data: {
                status: GenerationStatus.SUCCEEDED,
                designId: design.id,
                provider,
                error: null,
                finishedAt: new Date(),
            },
        });

        log("info", "generate.succeeded", {
            requestId,
            jobId,
            from: "RUNNING",
            to: "SUCCEEDED",
            attempt,
            provider,
            durationMs: Date.now() - start,
        });

        return NextResponse.json(
            {
                ok: true,
                designId: design.id,
                provider,
            },
            { headers: { "X-Request-Id": requestId } }
        );
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : "Design generation failed";

        if (jobId) {
            const transient = isTransientGenerationError(error);
            if (transient) {
                log("warn", "generate.transient_failure", {
                    requestId,
                    jobId,
                    from: "RUNNING",
                    to: "QUEUED",
                    attempt,
                    durationMs: Date.now() - start,
                    errorClass: "transient",
                    error: message,
                });
                // Reset to QUEUED and return 500 so QStash retries
                await prisma.generationJob.updateMany({
                    where: { id: jobId, status: GenerationStatus.RUNNING },
                    data: {
                        status: GenerationStatus.QUEUED,
                        error: message,
                    },
                });
                return NextResponse.json(
                    { error: message },
                    { status: 500, headers: { "X-Request-Id": requestId } }
                );
            }

            log("error", "generate.permanent_failure", {
                requestId,
                jobId,
                from: "RUNNING",
                to: "FAILED",
                attempt,
                durationMs: Date.now() - start,
                errorClass: "permanent",
                error: message,
            });
            // Permanent error: mark FAILED and return 200 to stop retrying
            await prisma.generationJob.updateMany({
                where: { id: jobId, status: GenerationStatus.RUNNING },
                data: {
                    status: GenerationStatus.FAILED,
                    error: message,
                    finishedAt: new Date(),
                },
            });
            return NextResponse.json(
                { ok: true, failed: message },
                { headers: { "X-Request-Id": requestId } }
            );
        }

        log("error", "generate.worker_error", {
            requestId,
            durationMs: Date.now() - start,
            errorClass: "transient",
            error: message,
        });
        return NextResponse.json(
            { error: message },
            { status: 500, headers: { "X-Request-Id": requestId } }
        );
    }
}
