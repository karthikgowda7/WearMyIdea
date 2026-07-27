import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getPrintroveToken } from "@/lib/printrove";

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

        /* 2. Authenticate with Printrove */
        const { access_token: token } = await getPrintroveToken();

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
            // Return all-in-stock fallback so the UI stays usable
            return NextResponse.json(allInStockFallback());
        }

        const catalog = await catalogRes.json();

        /* 4. Extract child products from the response.
         *    The Printrove API returns: { status: "success", product: { id, name, children: [...] } }
         *    Log the top-level shape once for debugging, then resolve the correct path. */
        console.log(
            "[printrove-stock] response top-level keys:",
            Object.keys(catalog ?? {})
        );

        type PrintroveChild = {
            id: number;
            name?: string;
            is_active?: boolean;
            in_stock?: boolean;
            stock_status?: string;
        };

        const children: PrintroveChild[] =
            // Actual Printrove shape: { status, product: { children: [...] } }
            catalog?.product?.children ??
            // Legacy / alternative shapes kept as fallbacks
            catalog?.data?.children ??
            catalog?.data ??
            catalog?.variants ??
            [];

        if (!Array.isArray(children) || children.length === 0) {
            console.warn(
                "[printrove-stock] No child products found. product keys:",
                catalog?.product ? Object.keys(catalog.product) : "N/A"
            );
            return NextResponse.json(allInStockFallback());
        }

        /* 5. Parse each child to determine color, size, and stock. */
        const stock: StockEntry[] = [];

        for (const child of children) {
            const parsed = child.name ? parseColorSize(child.name) : null;
            if (!parsed) continue;

            let stockStatus: StockEntry["stockStatus"] = "in_stock";

            if (typeof child.stock_status === "string") {
                stockStatus =
                    child.stock_status === "in_stock" ? "in_stock" : "out_of_stock";
            } else if (typeof child.in_stock === "boolean") {
                stockStatus = child.in_stock ? "in_stock" : "out_of_stock";
            } else if (typeof child.is_active === "boolean") {
                stockStatus = child.is_active ? "in_stock" : "out_of_stock";
            }

            stock.push({
                variantId: child.id,
                color: parsed.color,
                size: parsed.size,
                stockStatus,
            });
        }

        if (stock.length === 0) {
            console.warn(
                "[printrove-stock] No variants matched color+size parsing. Sample names:",
                children.slice(0, 3).map((c) => c.name ?? "(no name)")
            );
            return NextResponse.json(allInStockFallback());
        }

        return NextResponse.json(stock, {
            headers: {
                "Cache-Control": "public, s-maxage=300, stale-while-revalidate=60",
            },
        });
    } catch (err) {
        console.error("[printrove-stock] error", err);
        // On error, return all-in-stock so the user can still order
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

