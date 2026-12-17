import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { GenerationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/generate-design/jobs/[jobId]
 *
 * Polling endpoint for the Studio client. Verifies Clerk auth + DB ownership,
 * and returns `{ status, design, error }` with `Cache-Control: no-store`.
 */
export async function GET(
    _req: Request,
    context: { params: Promise<{ jobId: string }> }
) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const dbUser = await prisma.user.findUnique({
            where: { clerkId: userId },
        });
        if (!dbUser) {
            return NextResponse.json({ error: "User not found" }, { status: 404 });
        }

        const { jobId } = await context.params;

        const job = await prisma.generationJob.findUnique({
            where: { id: jobId },
            include: {
                design: true,
            },
        });

        if (!job) {
            return NextResponse.json({ error: "Job not found" }, { status: 404 });
        }

        if (job.userId !== dbUser.id) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        return NextResponse.json(
            {
                status: job.status,
                design: job.status === GenerationStatus.SUCCEEDED ? job.design : null,
                error: job.error,
                provider: job.provider,
            },
            {
                headers: {
                    "Cache-Control": "no-store",
                },
            }
        );
    } catch (error) {
        console.error("[generate-design/jobs/[jobId]]", error);
        return NextResponse.json(
            { error: "Failed to fetch job status" },
            { status: 500 }
        );
    }
}
