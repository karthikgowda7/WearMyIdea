import { GoogleGenAI } from "@google/genai";
import { uploadImageFromUrl } from "@/lib/cloudinary";
import { prisma } from "@/lib/prisma";

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
});

const GEMINI_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-2.0-flash-lite",
] as const;

const BACKGROUND_SUFFIX =
    ", flat solid white background, no shadows, no gradient, no vignette, no background texture, studio lighting, t-shirt print design, sharp clean edges, centered";

const NEGATIVE_PROMPT =
    "gradient background, vignette, shadow, blurred background, painted background, brush strokes, circular background, textured background, scenery, landscape, photo background, bokeh, depth of field, framed, border";

/**
 * Classifies generation errors for QStash retry control:
 * - Network, timeout, 429, or 5xx errors -> transient (return 500 to retry)
 * - 4xx validation / content errors -> permanent (mark FAILED, return 200)
 */
export function isTransientGenerationError(err: unknown): boolean {
    if (err instanceof Error) {
        if (
            err.name === "AbortError" ||
            err.name === "TimeoutError" ||
            err.name === "TypeError"
        ) {
            return true;
        }
        const msg = err.message.toLowerCase();
        if (
            msg.includes("timeout") ||
            msg.includes("fetch failed") ||
            msg.includes("network") ||
            msg.includes("econnreset") ||
            msg.includes("returned 429") ||
            /returned 5\d\d/.test(msg)
        ) {
            return true;
        }
        if (/returned 4\d\d/.test(msg)) {
            return false;
        }
    }
    return true;
}

/**
 * Executes the full AI generation pipeline:
 * 1. Gemini prompt enhancement fallback chain (2.5-flash -> 2.0-flash -> 2.0-flash-lite -> raw)
 * 2. Pollinations image generation fallback chain (1536 turbo -> 1536 flux -> 1024 turbo -> 1024 short)
 * 3. Cloudinary upload + Design DB creation
 *
 * Returns the created Design and the `provider` string recording which models succeeded.
 */
export async function runDesignGeneration(userId: string, prompt: string) {
    let enhancedPrompt = prompt;
    let geminiProvider = "raw-prompt";

    for (const model of GEMINI_MODELS) {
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
                geminiProvider = model;
                break;
            }
        } catch (err) {
            console.warn(
                `Gemini generation warning with model ${model}:`,
                err instanceof Error ? err.message : err
            );
        }
    }

    if (!enhancedPrompt.toLowerCase().includes("flat solid white background")) {
        enhancedPrompt =
            enhancedPrompt.replace(/[.,;:!?\s]+$/, "") + BACKGROUND_SUFFIX;
    }

    const MAX_PROMPT_CHARS = 600;
    const trimmed = enhancedPrompt.slice(0, MAX_PROMPT_CHARS);
    const lastSpace = trimmed.lastIndexOf(" ");
    const safePrompt = (
        lastSpace > 0 ? trimmed.slice(0, lastSpace) : trimmed
    ).trim();

    const cleanPrompt = safePrompt
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const encodedPrompt = encodeURIComponent(cleanPrompt);
    const encodedNegative = encodeURIComponent(NEGATIVE_PROMPT);
    const shortEncodedPrompt = encodeURIComponent(cleanPrompt.slice(0, 200).trim());
    const seed = Math.floor(Math.random() * 2147483647);

    const candidates = [
        {
            label: "pollinations:turbo@1536",
            url: `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1536&height=1536&nologo=true&model=turbo&seed=${seed}&negative_prompt=${encodedNegative}`,
        },
        {
            label: "pollinations:flux@1536",
            url: `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1536&height=1536&nologo=true&model=flux&seed=${seed}&negative_prompt=${encodedNegative}`,
        },
        {
            label: "pollinations:turbo@1024",
            url: `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&model=turbo&seed=${seed}&negative_prompt=${encodedNegative}`,
        },
        {
            label: "pollinations:turbo@1024-short",
            url: `https://image.pollinations.ai/prompt/${shortEncodedPrompt}?width=1024&height=1024&nologo=true&model=turbo&seed=${seed}&negative_prompt=${encodedNegative}`,
        },
    ];

    const { url: cloudinaryUrl, publicId: cloudinaryPublicId, sourceUrl } =
        await uploadImageFromUrl(candidates.map((c) => c.url));

    const matchedCandidate = candidates.find((c) => c.url === sourceUrl);
    const imageProvider = matchedCandidate?.label ?? "pollinations";
    const provider = `${geminiProvider} -> ${imageProvider}`;

    const design = await prisma.design.create({
        data: {
            prompt,
            enhancedPrompt,
            imageUrl: cloudinaryUrl,
            cloudinaryPublicId,
            bgRemovalStatus: "complete",
            userId,
        },
    });

    return { design, provider };
}
