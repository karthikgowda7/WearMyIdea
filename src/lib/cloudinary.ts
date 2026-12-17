import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

/**
 * Downloads an image from a URL (with a long timeout for slow generators
 * like Pollinations), then uploads the binary buffer to Cloudinary with
 * Pixelz background removal queued.
 *
 * Returns IMMEDIATELY after upload — does NOT poll for bg-removal completion.
 * The caller stores the publicId so a lightweight client-side polling endpoint
 * can check when Pixelz finishes (avoids blowing Vercel Hobby's 60 s limit).
 *
 * WHY NOT cloudinary.uploader.upload(url):
 *   Cloudinary's server fetches the URL itself and has a short internal
 *   timeout. Pollinations generates images on-demand (10–30 s) so Cloudinary
 *   hits the URL before the image is ready and gets a 500.
 *
 * WHY fetch() instead of axios:
 *   fetch() is built into Node 18+ (used by Next.js 14+), no extra dep needed.
 */
export async function uploadImageFromUrl(
    imageUrl: string | string[],
    fallbackUrl?: string
): Promise<{ url: string; publicId: string; sourceUrl: string }> {
    const urlsToTry: string[] = Array.isArray(imageUrl)
        ? [...imageUrl]
        : [imageUrl];

    if (fallbackUrl && !urlsToTry.includes(fallbackUrl)) {
        urlsToTry.push(fallbackUrl);
    }

    let lastError: Error | null = null;
    let response: Response | null = null;
    let succeededUrl = "";

    for (const url of urlsToTry) {
        try {
            const seedMatch = url.match(/[?&]seed=([^&]+)/);
            if (seedMatch) {
                const seedVal = Number(seedMatch[1]);
                console.log(
                    `[Pollinations Fetch] Attempting image download (Seed: ${seedVal}, Valid <= 2147483647: ${seedVal <= 2147483647}) from URL: ${url}`
                );
            } else {
                console.log(`Attempting image download from: ${url}`);
            }
            const res = await fetch(url, {
                signal: AbortSignal.timeout(60_000),
                headers: {
                    "User-Agent":
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                    Accept: "image/webp,image/png,image/*,*/*",
                },
            });

            if (res.ok) {
                response = res;
                succeededUrl = url;
                console.log("Successfully fetched image from Pollinations.");
                break;
            } else {
                console.warn(
                    `Image fetch failed (${res.status} ${res.statusText}). Trying next fallback...`
                );
                lastError = new Error(
                    `Pollinations returned ${res.status} ${res.statusText}`
                );
            }
        } catch (error) {
            console.warn(`Fetch error for URL (${url}):`, error);
            lastError =
                error instanceof Error ? error : new Error("Fetch failed");
        }
    }

    if (!response || !response.ok) {
        throw (
            lastError ||
            new Error("All attempts to download generated image failed.")
        );
    }

    const contentType =
        response.headers.get("content-type") ?? "image/png";

    const arrayBuffer = await response.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString("base64");
    const dataUri = `data:${contentType};base64,${base64}`;

    console.log(
        `Image downloaded (${Math.round(arrayBuffer.byteLength / 1024)} KB). Uploading to Cloudinary…`
    );

    const result = await cloudinary.uploader.upload(dataUri, {
        folder: "wearmyidea",
        format: "png",
    });

    console.log(
        `Cloudinary upload success: ${result.secure_url} [public_id=${result.public_id}]`
    );

    // Return immediately — Pixelz processes asynchronously on Cloudinary's side.
    // The client will poll /api/design-bg-status to check when it's done.
    return { url: result.secure_url, publicId: result.public_id, sourceUrl: succeededUrl };
}

export default cloudinary;