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
You are an expert t-shirt design prompt engineer. Your output is sent directly to an AI image generator (Pollinations/Flux). The generated image will be printed on a t-shirt using DTG (Direct-to-Garment) printing.

Your task: rewrite the user's idea into a detailed AI image prompt optimized for t-shirt print artwork.

CRITICAL RULES:

1. PRESERVE THE SUBJECT: Keep ALL subjects, characters, objects, animals, and actions from the user's idea. Never remove or alter the core content.

2. FORCE FLAT ISOLATED BACKGROUND: Unless the user's original prompt explicitly requests a scene, landscape, poster, background objects, or environment, you MUST describe the subject as isolated on a FLAT, SOLID, UNIFORM background. Use ALL of these exact phrases in the output:
   - "flat solid white background"
   - "studio product photography lighting"
   - "no shadow, no vignette, no gradient, no texture in background"
   - "sharp clean edges around subject"
   - "centered composition, subject fills frame"

3. BANNED PHRASING — NEVER use these unless the user explicitly asked for them:
   "photo of", "standing in", "in a [place]", "painted background", "circular background",
   "brush stroke", "bokeh", "blurred background", "vintage", "portrait photography style",
   "dramatic lighting", "atmospheric", "moody", "cinematic", "depth of field",
   "background of a...", "vignette", "gradient background"

4. MANDATORY SUFFIX — You MUST append this exact text at the END of your output (after all subject description):
   ", flat solid white background, no shadows, no gradient, no vignette, no background texture, studio lighting, t-shirt print design, sharp clean edges, centered"

5. OUTPUT: Return ONLY the final enhanced prompt text. No intro, no commentary, no quotes.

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

        // Ensure the background-isolation suffix is present even if Gemini didn't append it
        const BACKGROUND_SUFFIX = ", flat solid white background, no shadows, no gradient, no vignette, no background texture, studio lighting, t-shirt print design, sharp clean edges, centered";
        if (!enhancedPrompt.toLowerCase().includes("flat solid white background")) {
            enhancedPrompt = enhancedPrompt.replace(/[.,;:!?\s]+$/, "") + BACKGROUND_SUFFIX;
        }

        const MAX_PROMPT_CHARS = 600;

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

        // Negative prompt to suppress backgrounds, gradients, and scene elements
        const negativePrompt = "gradient background, vignette, shadow, blurred background, painted background, brush strokes, circular background, textured background, scenery, landscape, photo background, bokeh, depth of field, framed, border";

        const encodedPrompt = encodeURIComponent(cleanPrompt);
        const encodedNegative = encodeURIComponent(negativePrompt);
        const shortEncodedPrompt = encodeURIComponent(cleanPrompt.slice(0, 200).trim());
        // Pollinations requires a valid signed 32-bit integer for the seed parameter (<= 2147483647).
        // Using Date.now() produced an oversized 13-digit number causing 400 validation failures.
        const seed = Math.floor(Math.random() * 2147483647);
        console.log(`[Pollinations] Generated valid 32-bit integer seed: ${seed} (Valid <= 2147483647: ${seed <= 2147483647})`);

        // Try high-speed, high-availability model (turbo) first to prevent 500 server queue timeouts,
        // then fallback to standard flux, default parameters, and reduced resolution/prompt safety nets.
        // All candidate URLs reuse the EXACT SAME valid deterministic seed across retries.
        // negative_prompt is included on all URLs to suppress gradient/vignette/scene backgrounds.
        const pollinationsUrls = [
            `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&model=turbo&seed=${seed}&negative_prompt=${encodedNegative}`,
            `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&model=flux&seed=${seed}&negative_prompt=${encodedNegative}`,
            `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&seed=${seed}&negative_prompt=${encodedNegative}`,
            `https://image.pollinations.ai/prompt/${shortEncodedPrompt}?width=768&height=768&nologo=true&model=turbo&seed=${seed}&negative_prompt=${encodedNegative}`,
        ];

        const { url: cloudinaryUrl, publicId: cloudinaryPublicId } =
            await uploadImageFromUrl(
                pollinationsUrls
            );

        const design =
            await prisma.design.create({
                data: {
                    prompt,
                    enhancedPrompt,
                    imageUrl: cloudinaryUrl,
                    cloudinaryPublicId,
                    bgRemovalStatus: "complete", // Background removal disabled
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