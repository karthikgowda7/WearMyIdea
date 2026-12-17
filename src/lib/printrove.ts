import {
    PRINTROVE_PRINT_WIDTH,
    PRINTROVE_PRINT_HEIGHT,
} from "./printrove-variants";
import { redis } from "@/lib/redis";

const PRINT_TYPE = "DTG";

/**
 * Typed Printrove HTTP error so the QStash worker can classify
 * transient failures (429 / 5xx -> retry) vs permanent 4xx validation errors.
 */
export class PrintroveApiError extends Error {
    public readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = "PrintroveApiError";
        this.status = status;
    }
}

// ── Token caching ──────────────────────────────────────────────────────────
// Serverless instances don't share memory, so we cache the Printrove token in
// Redis (TTL 3300s, just under 1h) instead of a module-level variable.
const PRINTROVE_TOKEN_KEY = "printrove:token";
const PRINTROVE_TOKEN_TTL_SEC = 3300;

/** Authenticate with Printrove and return an access token (cached in Redis). */
export async function getPrintroveToken(): Promise<string> {
    try {
        const cached = await redis.get<string>(PRINTROVE_TOKEN_KEY);
        if (cached) {
            return cached;
        }
    } catch (err) {
        console.warn("[printrove] Redis token read failed, fetching fresh:", err);
    }

    const response = await fetch(
        "https://api.printrove.com/api/external/token",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                email: process.env.PRINTROVE_EMAIL,
                password: process.env.PRINTROVE_PASSWORD,
            }),
        }
    );

    if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new PrintroveApiError(
            `Printrove auth failed (${response.status}): ${text}`,
            response.status
        );
    }

    const data = await response.json();
    const token: string = data.access_token;

    try {
        await redis.set(PRINTROVE_TOKEN_KEY, token, { ex: PRINTROVE_TOKEN_TTL_SEC });
    } catch (err) {
        console.warn("[printrove] Redis token write failed:", err);
    }

    return token;
}

// ── Design upload ──────────────────────────────────────────────────────────

/** Upload a design to Printrove via URL. Returns the created design. */
export async function uploadDesignFromUrl(
    token: string,
    imageUrl: string,
    name: string
): Promise<{ id: number; name: string }> {
    const response = await fetch(
        "https://api.printrove.com/api/external/designs/url",
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                url: imageUrl,
                name,
            }),
        }
    );

    const data = await response.json();

    if (!response.ok) {
        const errorMsg =
            data?.message ||
            data?.error ||
            JSON.stringify(data);
        throw new PrintroveApiError(
            `Printrove design upload failed (${response.status}): ${errorMsg}`,
            response.status
        );
    }

    // Printrove wraps the design inside `data` or returns it directly
    const design = data?.data ?? data?.design ?? data;

    if (!design?.id) {
        throw new Error(
            `Printrove design upload returned unexpected shape: ${JSON.stringify(data)}`
        );
    }

    return { id: design.id, name: design.name ?? name };
}

// ── Order creation ─────────────────────────────────────────────────────────

export interface PrintroveSidePlacement {
    id: number;
    dimensions: {
        width: number;
        height: number;
        top: number;
        left: number;
    };
}

/** Shape of the data needed to create a Printrove order. */
export interface PrintroveOrderInput {
    referenceNumber: string;
    variantId: number;
    retailPrice: number;

    /** Legacy / fallback: single Printrove design ID for front print */
    designId?: number;

    /** Explicit front/back side design configurations matching Printrove API schema */
    design?: {
        front?: PrintroveSidePlacement;
        back?: PrintroveSidePlacement;
    };

    /** Explicit flag for plain garments without design prints */
    isPlain?: boolean;

    customerName: string;
    email?: string;
    phone: string;

    addressLine1: string;
    city: string;
    state: string;
    pincode: string;
}

/** Create a fulfillment order on Printrove. Returns the created order data. */
export async function createPrintroveOrder(
    token: string,
    input: PrintroveOrderInput
) {
    const designPayload: { front?: PrintroveSidePlacement; back?: PrintroveSidePlacement } = {};

    if (input.design?.front) {
        designPayload.front = input.design.front;
    } else if (input.designId && !input.design?.back && !input.isPlain) {
        // Legacy fallback: single designId -> front print at full dimensions
        designPayload.front = {
            id: input.designId,
            dimensions: {
                width: PRINTROVE_PRINT_WIDTH,
                height: PRINTROVE_PRINT_HEIGHT,
                top: 0,
                left: 0,
            },
        };
    }

    if (input.design?.back) {
        designPayload.back = input.design.back;
    }

    const isPlainOrder = input.isPlain ?? (Object.keys(designPayload).length === 0);

    interface OrderProductItem {
        product_id: number;
        quantity: number;
        is_plain: boolean;
        print_type: string;
        design?: {
            front?: PrintroveSidePlacement;
            back?: PrintroveSidePlacement;
        };
    }

    const orderProductItem: OrderProductItem = {
        product_id: input.variantId,
        quantity: 1,
        is_plain: isPlainOrder,
        print_type: PRINT_TYPE,
    };

    if (!isPlainOrder) {
        orderProductItem.design = designPayload;
    }

    const response = await fetch(
        "https://api.printrove.com/api/external/orders",
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                reference_number:
                    input.referenceNumber,

                // retail_price is the customer-charged price (Order.amount),
                // NOT a Printrove cost basis. Printrove uses this for invoice/labeling.
                retail_price: input.retailPrice,

                customer: {
                    name: input.customerName,
                    email: input.email,
                    // Printrove expects `number` as an integer (10-digit Indian phone)
                    number: parseInt(input.phone.replace(/\D/g, ""), 10) || input.phone,
                    address1: input.addressLine1,
                    // address2 is required by Printrove (3-50 chars). We don't collect
                    // a separate address line 2, so we reuse city as a safe fallback.
                    address2: input.city,
                    // Printrove expects `pincode` as an integer
                    pincode: parseInt(input.pincode, 10) || input.pincode,
                    state: input.state,
                    city: input.city,
                    country: "India",
                },

                order_products: [orderProductItem],

                cod: false,
            }),
        }
    );

    const data = await response.json();

    if (!response.ok) {
        // Extract the most useful error message from Printrove's response.
        // Printrove may return { message: "..." }, { error: "..." },
        // or { errors: { field: ["..."] } }.
        let errorMsg: string;

        if (data?.message) {
            errorMsg = data.message;
        } else if (data?.error) {
            errorMsg = data.error;
        } else if (data?.errors) {
            // Flatten validation errors into a readable string
            const errs = Object.entries(data.errors)
                .map(
                    ([field, msgs]) =>
                        `${field}: ${Array.isArray(msgs) ? msgs.join(", ") : msgs}`
                )
                .join("; ");
            errorMsg = errs;
        } else {
            errorMsg = JSON.stringify(data);
        }

        throw new PrintroveApiError(
            `Printrove order failed (${response.status}): ${errorMsg}`,
            response.status
        );
    }

    return data;
}

// ── Order status sync ──────────────────────────────────────────────────────

/** Fetch live order status and tracking info from Printrove. */
export async function getPrintroveOrderDetails(
    token: string,
    printroveOrderId: string
) {
    try {
        const response = await fetch(
            `https://api.printrove.com/api/external/orders/${printroveOrderId}`,
            {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
            }
        );

        if (!response.ok) return null;

        const data = await response.json();
        const orderData = data?.data ?? data?.order ?? data;
        return orderData;
    } catch (err) {
        console.error("[Printrove fetch order details error]", err);
        return null;
    }
}