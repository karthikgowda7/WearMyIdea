/**
 * Printrove variant mapping — single source of truth.
 *
 * These are catalog child variant IDs for:
 * Parent Product 460 — "Half Sleeve Round Neck T-Shirt"
 * Category 25 — "Men's Clothing"
 *
 * Print area: 4680 × 5880 px (same for front and back).
 */

export const PRINTROVE_PRINT_WIDTH = 4680;
export const PRINTROVE_PRINT_HEIGHT = 5880;

export interface PrintDimensions {
    width: number;
    height: number;
    top: number;
    left: number;
}

/** Convert normalized coordinates [0..1] to Printrove pixel coordinates (4680 × 5880 px). */
export function toPrintroveDimensions(
    normWidth: number,
    normHeight: number,
    normLeft: number,
    normTop: number
): PrintDimensions {
    return {
        width: Math.min(PRINTROVE_PRINT_WIDTH, Math.max(100, Math.round(normWidth * PRINTROVE_PRINT_WIDTH))),
        height: Math.min(PRINTROVE_PRINT_HEIGHT, Math.max(100, Math.round(normHeight * PRINTROVE_PRINT_HEIGHT))),
        left: Math.max(0, Math.min(PRINTROVE_PRINT_WIDTH - 100, Math.round(normLeft * PRINTROVE_PRINT_WIDTH))),
        top: Math.max(0, Math.min(PRINTROVE_PRINT_HEIGHT - 100, Math.round(normTop * PRINTROVE_PRINT_HEIGHT))),
    };
}

export const PRINTROVE_VARIANTS: Record<
    string,
    Record<string, number>
> = {
    White: {
        S: 264,
        M: 265,
        L: 266,
        XL: 267,
    },
    Black: {
        S: 269,
        M: 270,
        L: 271,
        XL: 272,
    },
};

/** Resolve a color + size to a Printrove catalog variant ID. */
export function resolveVariantId(
    color: string,
    size: string
): number {
    const sizeMap = PRINTROVE_VARIANTS[color];

    if (!sizeMap) {
        throw new Error(
            `Unknown color: ${color}`
        );
    }

    const variantId = sizeMap[size];

    if (!variantId) {
        throw new Error(
            `Unknown size "${size}" for color "${color}"`
        );
    }

    return variantId;
}
