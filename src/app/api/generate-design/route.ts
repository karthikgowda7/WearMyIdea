import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import { uploadImageFromUrl } from "@/lib/cloudinary";
import { prisma } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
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

export async function POST(req: Request) {
    try {
        const { userId } = await auth();

        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const { prompt } = await req.json();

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

        const modelsToTry = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite"];
        let enhancedPrompt = prompt;

        for (const model of modelsToTry) {
            try {
                const enhancedResponse = await ai.models.generateContent({
                    model,
                    contents: `
You are an expert t-shirt design prompt engineer.

Your task is to EXPAND the user's idea, not replace it.

Rules:
- Keep ALL important subjects from the user's idea.
- Never remove or change the main character, object, animal, or action.
- Add artistic detail, composition, style, colors, and t-shirt print considerations.
- Create a prompt suitable for AI image generation.
- Return ONLY the final enhanced prompt.

User idea:
${prompt}
`,
                });

                if (enhancedResponse.text?.trim()) {
                    enhancedPrompt = enhancedResponse.text.trim();
                    break;
                }
            } catch (err) {
                console.warn(`Gemini generation warning with model ${model}:`, err instanceof Error ? err.message : err);
            }
        }

        const MAX_PROMPT_CHARS = 300;

        const trimmed =
            enhancedPrompt.slice(0, MAX_PROMPT_CHARS);

        const lastSpace =
            trimmed.lastIndexOf(" ");

        const safePrompt =
            (
                lastSpace > 0
                    ? trimmed.slice(0, lastSpace)
                    : trimmed
            ).trim();

        // Sanitize prompt: remove newlines/tabs and collapse multiple spaces
        const cleanPrompt = safePrompt
            .replace(/[\r\n\t]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();

        const encodedPrompt = encodeURIComponent(cleanPrompt);
        const shortEncodedPrompt = encodeURIComponent(cleanPrompt.slice(0, 150).trim());
        // Pollinations requires a valid signed 32-bit integer for the seed parameter (<= 2147483647).
        // Using Date.now() produced an oversized 13-digit number causing 400 validation failures.
        const seed = Math.floor(Math.random() * 2147483647);
        console.log(`[Pollinations] Generated valid 32-bit integer seed: ${seed} (Valid <= 2147483647: ${seed <= 2147483647})`);

        // Try high-speed, high-availability model (turbo) first to prevent 500 server queue timeouts,
        // then fallback to standard flux, default parameters, and reduced resolution/prompt safety nets.
        // All candidate URLs reuse the EXACT SAME valid deterministic seed across retries.
        const pollinationsUrls = [
            `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&model=turbo&seed=${seed}`,
            `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&model=flux&seed=${seed}`,
            `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&seed=${seed}`,
            `https://image.pollinations.ai/prompt/${shortEncodedPrompt}?width=768&height=768&nologo=true&model=turbo&seed=${seed}`,
        ];

        const cloudinaryUrl =
            await uploadImageFromUrl(
                pollinationsUrls
            );

        const design =
            await prisma.design.create({
                data: {
                    prompt,
                    enhancedPrompt,
                    imageUrl: cloudinaryUrl,
                    userId: dbUser.id,
                },
            });

        return NextResponse.json(design);
    } catch (error) {
        console.error(
            "GENERATE DESIGN ERROR:",
            error
        );

        const message =
            error instanceof Error
                ? error.message
                : "Failed to generate design";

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

        const { designId } =
            await req.json();

        const dbUser =
            await prisma.user.findUnique({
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

        const design =
            await prisma.design.findUnique({
                where: {
                    id: designId,
                },
            });

        if (
            !design ||
            design.userId !== dbUser.id
        ) {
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