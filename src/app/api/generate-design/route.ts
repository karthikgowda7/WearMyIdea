import { NextResponse } from "next/server";
import { GenerationStatus } from "@prisma/client";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { enqueueGenerationJob } from "@/lib/qstash";
import { aiLimiter, aiDailyLimiter, checkLimit } from "@/lib/rateLimit";

const createGenerationSchema = z.object({
    prompt: z
        .string()
        .trim()
        .min(3, "Prompt must be at least 3 characters.")
        .max(500, "Prompt must be 500 characters or fewer."),
});

export async function GET() {
    try {
        const { userId } = await auth();

        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const burst = await checkLimit(aiLimiter, userId);
        if (!burst.ok) {
            return NextResponse.json(
                { error: "Too many requests" },
                { status: 429, headers: burst.headers }
            );
        }

        const daily = await checkLimit(aiDailyLimiter, userId);
        if (!daily.ok) {
            return NextResponse.json(
                { error: "Daily generation limit reached" },
                { status: 429, headers: daily.headers }
            );
        }

        const dbUser = await prisma.user.findUnique({
            where: {
                clerkId: userId,
            },
        });

        if (!dbUser) {
            return NextResponse.json(
                { error: "User not found" },
                { status: 404 }
            );
        }

        const designs = await prisma.design.findMany({
            where: {
                userId: dbUser.id,
            },
            orderBy: {
                createdAt: "desc",
            },
        });

        return NextResponse.json(designs);
    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { error: "Something went wrong" },
            { status: 500 }
        );
    }
}

/**
 * POST /api/generate-design
 *
 * Submits an async AI generation job onto QStash and returns 202 Accepted
 * immediately with `{ jobId, statusUrl }` so the client can poll for completion
 * without hitting Vercel serverless request timeouts.
 */
export async function POST(req: Request) {
    try {
        const { userId } = await auth();

        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const burst = await checkLimit(aiLimiter, userId);
        if (!burst.ok) {
            return NextResponse.json(
                { error: "Too many requests" },
                { status: 429, headers: burst.headers }
            );
        }

        const daily = await checkLimit(aiDailyLimiter, userId);
        if (!daily.ok) {
            return NextResponse.json(
                { error: "Daily generation limit reached" },
                { status: 429, headers: daily.headers }
            );
        }

        const body = await req.json();
        const parsed = createGenerationSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                {
                    error:
                        parsed.error.issues[0]?.message ??
                        "Invalid prompt.",
                },
                { status: 400 }
            );
        }

        const dbUser = await prisma.user.findUnique({
            where: {
                clerkId: userId,
            },
        });

        if (!dbUser) {
            return NextResponse.json(
                { error: "User not found" },
                { status: 404 }
            );
        }

        const job = await prisma.generationJob.create({
            data: {
                userId: dbUser.id,
                prompt: parsed.data.prompt,
                status: GenerationStatus.QUEUED,
            },
        });

        try {
            await enqueueGenerationJob(job.id);
        } catch (enqueueErr) {
            const msg =
                enqueueErr instanceof Error
                    ? enqueueErr.message
                    : "Failed to enqueue generation job";
            await prisma.generationJob.update({
                where: { id: job.id },
                data: {
                    status: GenerationStatus.FAILED,
                    error: msg,
                    finishedAt: new Date(),
                },
            });
            return NextResponse.json({ error: msg }, { status: 500 });
        }

        return NextResponse.json(
            {
                jobId: job.id,
                statusUrl: `/api/generate-design/jobs/${job.id}`,
            },
            { status: 202 }
        );
    } catch (error) {
        console.error("GENERATE DESIGN SUBMIT ERROR:", error);

        const message =
            error instanceof Error
                ? error.message
                : "Failed to submit design generation";

        return NextResponse.json(
            { error: message },
            { status: 500 }
        );
    }
}

export async function DELETE(req: Request) {
    try {
        const { userId } = await auth();

        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const burst = await checkLimit(aiLimiter, userId);
        if (!burst.ok) {
            return NextResponse.json(
                { error: "Too many requests" },
                { status: 429, headers: burst.headers }
            );
        }

        const daily = await checkLimit(aiDailyLimiter, userId);
        if (!daily.ok) {
            return NextResponse.json(
                { error: "Daily generation limit reached" },
                { status: 429, headers: daily.headers }
            );
        }

        const { designId } = await req.json();

        const dbUser = await prisma.user.findUnique({
            where: {
                clerkId: userId,
            },
        });

        if (!dbUser) {
            return NextResponse.json(
                { error: "User not found" },
                { status: 404 }
            );
        }

        const design = await prisma.design.findUnique({
            where: {
                id: designId,
            },
        });

        if (!design || design.userId !== dbUser.id) {
            return NextResponse.json(
                { error: "Forbidden" },
                { status: 403 }
            );
        }

        // Prevent deletion if any orders reference this design.
        // Deleting would cause a foreign key constraint error in the database.
        const linkedOrderCount = await prisma.order.count({
            where: { designId },
        });

        if (linkedOrderCount > 0) {
            return NextResponse.json(
                {
                    error: "Cannot delete — this design has existing orders linked to it.",
                },
                { status: 409 }
            );
        }

        await prisma.design.delete({
            where: { id: designId },
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { error: "Something went wrong" },
            { status: 500 }
        );
    }
}
