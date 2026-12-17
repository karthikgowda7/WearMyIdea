import { NextResponse } from "next/server";
import { Receiver } from "@upstash/qstash";
import { GenerationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

function getReceiver(): Receiver {
    const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
    const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
    if (!currentSigningKey || !nextSigningKey) {
        throw new Error("QStash signing keys are not configured");
    }
    return new Receiver({ currentSigningKey, nextSigningKey });
}

function parseFailureCallback(rawBody: string): {
    jobId: string | null;
    finalError: string;
} {
    try {
        const payload = JSON.parse(rawBody);
        let jobId: string | null = null;

        if (typeof payload?.sourceBody === "string") {
            const decoded = Buffer.from(payload.sourceBody, "base64").toString("utf8");
            const sourceJson = JSON.parse(decoded);
            jobId = typeof sourceJson?.jobId === "string" ? sourceJson.jobId : null;
        } else if (typeof payload?.jobId === "string") {
            jobId = payload.jobId;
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
            "Design generation failed after maximum retries.";

        return { jobId, finalError };
    } catch {
        return {
            jobId: null,
            finalError: "Design generation failed after maximum retries.",
        };
    }
}

/**
 * POST /api/jobs/generate-failed
 *
 * Dead-Letter Queue (DLQ) handler invoked by QStash `failureCallback` when
 * `/api/jobs/generate` exhausts all retries. Marks the job `FAILED`.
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

        const { jobId, finalError } = parseFailureCallback(rawBody);
        if (!jobId) {
            return NextResponse.json({ received: true, skipped: "no_job_id" });
        }

        await prisma.generationJob.updateMany({
            where: {
                id: jobId,
                status: { in: [GenerationStatus.QUEUED, GenerationStatus.RUNNING] },
            },
            data: {
                status: GenerationStatus.FAILED,
                error: finalError,
                finishedAt: new Date(),
            },
        });

        return NextResponse.json({ received: true, jobId });
    } catch (error) {
        console.error("[jobs/generate-failed]", error);
        return NextResponse.json(
            { error: "DLQ handler failed" },
            { status: 500 }
        );
    }
}
