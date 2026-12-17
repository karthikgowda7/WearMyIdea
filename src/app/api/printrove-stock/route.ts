import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getPrintroveToken } from "@/lib/printrove";
import { redis } from "@/lib/redis";

const STOCK_CACHE_KEY = "stock:460";
const STOCK_CACHE_TTL_SEC = 300;

/** Minimal stock shape returned to the frontend. */
export interface StockEntry {
    variantId: number;
    color: string;
    size: string;
    stockStatus: "in_stock" | "out_of_stock";
}

/** Known colors and sizes we support. */
const KNOWN_COLORS = ["White", "Black"] as const;
const KNOWN_SIZES = ["S", "M", "L", "XL"] as const;

/**
 * Try to extract color and size from a Printrove child product name.
 * Printrove names typically look like "Half Sleeve Round Neck T-Shirt - Black - XL".
 */
function parseColorSize(name: string): { color: string; size: string } | null {
    const lower = name.toLowerCase();
    const color = KNOWN_COLORS.find((c) => lower.includes(c.toLowerCase()));
    const size = KNOWN_SIZES.find((s) => {
        // Match exact size tokens (avoid "S" matching inside "Sleeve")
        const sizeRegex = new RegExp(`\\b${s}\\b`, "i");
        return sizeRegex.test(name);
    });
    if (color && size) return { color, size };
    return null;
}

/**
 * GET /api/printrove-stock
 *
 * Authenticates with Printrove, fetches catalog data for
 * Category 25 / Product 460, and returns stock status for
 * each color+size variant the ProductDesigner needs.
 */
export async function GET() {
    try {
        /* 1. Require a signed-in user to prevent abuse of Printrove credentials */
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        /* 2. Cache-aside lookup in Redis */
        try {
            const cached = await redis.get<StockEntry[]>(STOCK_CACHE_KEY);
            if (Array.isArray(cached) && cached.length > 0) {
                redis.incr("stats:stock:hit").catch(() => {});
                return NextResponse.json(cached, {
                    headers: {
                        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=60",
                        "X-Cache": "HIT",
                    },
                });
            }
        } catch (err) {
            console.warn("[printrove-stock] Redis read failed:", err);
        }

        redis.incr("stats:stock:miss").catch(() => {});

        /* 3. Authenticate with Printrove */
        const token = await getPrintroveToken();

        /* 3. Fetch catalog product variants */
        const catalogRes = await fetch(
            "https://api.printrove.com/api/external/categories/25/products/460",
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/json",
                },
                next: { revalidate: 300 },
            }
        );

        if (!catalogRes.ok) {
            console.error(
                "[printrove-stock] catalog fetch failed",
                catalogRes.status,
                await catalogRes.text().catch(() => "")
            );
            return NextResponse.json(allInStockFallback());
        }

        const catalog = await catalogRes.json();

        /* 4. Extract variants from the response. */
        type PrintroveVariant = {
            id: number;
            name?: string;
            color?: string;
            size?: string;
            stock_status?: string;
            in_stock?: boolean;
            is_active?: boolean;
        };

        const variants: PrintroveVariant[] = catalog?.product?.variants ?? [];

        if (!Array.isArray(variants) || variants.length === 0) {
            console.warn(
                "[printrove-stock] No variants found. product keys:",
                catalog?.product ? Object.keys(catalog.product) : "N/A"
            );
            return NextResponse.json(allInStockFallback());
        }

        /* 5. Parse each variant to determine color, size, and stock. */
        const stock: StockEntry[] = [];

        for (const variant of variants) {
            let color = variant.color;
            let size = variant.size;

            if (!color || !size) {
                const parsed = variant.name ? parseColorSize(variant.name) : null;
                if (!parsed) continue;
                color = parsed.color;
                size = parsed.size;
            }

            let stockStatus: StockEntry["stockStatus"] = "in_stock";

            if (typeof variant.stock_status === "string") {
                stockStatus = variant.stock_status === "in_stock" ? "in_stock" : "out_of_stock";
            } else if (typeof variant.in_stock === "boolean") {
                stockStatus = variant.in_stock ? "in_stock" : "out_of_stock";
            } else if (typeof variant.is_active === "boolean") {
                stockStatus = variant.is_active ? "in_stock" : "out_of_stock";
            }

            stock.push({
                variantId: variant.id,
                color,
                size,
                stockStatus,
            });
        }

        if (stock.length === 0) {
            console.warn("[printrove-stock] No variants matched color/size logic.");
            return NextResponse.json(allInStockFallback());
        }

        try {
            await redis.set(STOCK_CACHE_KEY, stock, { ex: STOCK_CACHE_TTL_SEC });
        } catch (err) {
            console.warn("[printrove-stock] Redis write failed:", err);
        }

        return NextResponse.json(stock, {
            headers: {
                "Cache-Control": "public, s-maxage=300, stale-while-revalidate=60",
                "X-Cache": "MISS",
            },
        });
    } catch (err) {
        console.error("[printrove-stock] error", err);
        return NextResponse.json(allInStockFallback());
    }
}

/** Fallback: mark every variant as in_stock so the UI never blocks. */
function allInStockFallback(): StockEntry[] {
    const result: StockEntry[] = [];
    for (const color of KNOWN_COLORS) {
        for (const size of KNOWN_SIZES) {
            result.push({ variantId: 0, color, size, stockStatus: "in_stock" });
        }
    }
    return result;
}

