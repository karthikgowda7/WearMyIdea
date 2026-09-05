import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import cloudinary from "@/lib/cloudinary";

interface CloudinaryResource {
    info?: {
        background_removal?: {
            cloudinary_ai?: { status?: string };
            pixelz?: { status?: string };
        };
    };
    secure_url?: string;
}

/**
 * GET /api/design-bg-status?designId=xxx
 *
 * Lightweight endpoint for client-side polling of Pixelz background removal.
 * Each invocation is a single Cloudinary Admin API call (~1-2 s), well within
 * Vercel Hobby's 60 s limit.
 *
 * Returns: { status: "pending" | "complete" | "failed", imageUrl: string }
 */
export async function GET(req: Request) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const designId = searchParams.get("designId");

        if (!designId) {
            return NextResponse.json(
                { error: "Missing designId" },
                { status: 400 }
            );
        }

        const dbUser = await prisma.user.findUnique({
            where: { clerkId: userId },
        });

        if (!dbUser) {
            return NextResponse.json(
                { error: "User not found" },
                { status: 404 }
            );
        }

        const design = await prisma.design.findUnique({
            where: { id: designId },
        });

        if (!design || design.userId !== dbUser.id) {
            return NextResponse.json(
                { error: "Forbidden" },
                { status: 403 }
            );
        }

        // Already resolved (complete, failed, or no bg removal was triggered)
        if (
            !design.cloudinaryPublicId ||
            design.bgRemovalStatus !== "pending"
        ) {
            return NextResponse.json({
                status: design.bgRemovalStatus ?? "complete",
                imageUrl: design.imageUrl,
            });
        }

        // ── Check Cloudinary for Cloudinary AI status ──
        try {
            const resource = await cloudinary.api.resource(
                design.cloudinaryPublicId
            );

            const res = resource as unknown as CloudinaryResource;

            // Cloudinary AI add-on status
            const aiStatus: string | undefined = res?.info
                ?.background_removal?.cloudinary_ai?.status;

            // Fallback for older images that used pixelz
            const pixelzStatus: string | undefined = res?.info
                ?.background_removal?.pixelz?.status;

            const bgStatus = aiStatus || pixelzStatus || "pending";

            console.log(
                `[BG Status] designId=${designId} public_id=${design.cloudinaryPublicId} status=${bgStatus}`
            );

            if (bgStatus === "complete") {
                const transparentUrl: string =
                    res?.secure_url ?? design.imageUrl ?? "";

                // Persist the transparent URL and mark as complete
                await prisma.design.update({
                    where: { id: designId },
                    data: {
                        imageUrl: transparentUrl,
                        bgRemovalStatus: "complete",
                    },
                });

                return NextResponse.json({
                    status: "complete",
                    imageUrl: transparentUrl,
                });
            }

            if (bgStatus === "failed") {
                await prisma.design.update({
                    where: { id: designId },
                    data: { bgRemovalStatus: "failed" },
                });

                return NextResponse.json({
                    status: "failed",
                    imageUrl: design.imageUrl,
                });
            }

            // Still processing
            return NextResponse.json({
                status: "pending",
                imageUrl: design.imageUrl,
            });
        } catch (cloudinaryError) {
            console.error(
                "[BG Status] Cloudinary API error:",
                cloudinaryError
            );

            // Don't crash — return pending so the client can retry
            return NextResponse.json({
                status: "pending",
                imageUrl: design.imageUrl,
            });
        }
    } catch (error) {
        console.error("[BG Status] Unexpected error:", error);

        return NextResponse.json(
            { error: "Something went wrong" },
            { status: 500 }
        );
    }
}
