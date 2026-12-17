import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { transition } from "@/lib/orderState";
import {
    getPrintroveToken,
    uploadDesignFromUrl,
    createPrintroveOrder,
    PrintroveSidePlacement,
    PrintroveApiError,
} from "@/lib/printrove";
import { PRINTROVE_PRINT_WIDTH, PRINTROVE_PRINT_HEIGHT } from "@/lib/printrove-variants";

interface PrintDimensionsJson {
    width: number;
    height: number;
    top: number;
    left: number;
}

/**
 * Classifies an error as transient (retryable by QStash) vs permanent (4xx validation).
 * - Network / fetch / timeout errors -> transient
 * - HTTP 429 or 5xx from Printrove -> transient
 * - HTTP 4xx (except 429) or missing required order fields -> permanent
 */
export function isTransientFulfillmentError(err: unknown): boolean {
    if (err instanceof PrintroveApiError) {
        return err.status === 429 || err.status >= 500;
    }
    if (err instanceof Error) {
        if (err.name === "AbortError" || err.name === "TimeoutError" || err.name === "TypeError") {
            return true;
        }
        const msg = err.message.toLowerCase();
        if (
            msg.includes("fetch failed") ||
            msg.includes("network") ||
            msg.includes("timeout") ||
            msg.includes("econnreset") ||
            msg.includes("etimedout")
        ) {
            return true;
        }
    }
    return false;
}

/**
 * Atomically marks a CREATED order as PAID and records `razorpayPaymentId` + `paidAt`.
 *
 * Idempotent: if the order is already PAID or beyond (e.g. a concurrent
 * webhook + verify-payment call), `transitioned` is `false` so the caller
 * knows NOT to enqueue a duplicate fulfillment job.
 */
export async function markOrderPaid(params: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
}) {
    const existing = await prisma.order.findUnique({
        where: { razorpayOrderId: params.razorpayOrderId },
    });

    if (!existing) {
        return { found: false as const };
    }

    if (existing.status !== OrderStatus.CREATED) {
        return {
            found: true as const,
            order: existing,
            transitioned: false,
        };
    }

    const won = await transition(
        existing.id,
        OrderStatus.CREATED,
        OrderStatus.PAID,
        {
            razorpayPaymentId: params.razorpayPaymentId,
            paidAt: new Date(),
        }
    );

    if (!won) {
        const latest = await prisma.order.findUnique({
            where: { id: existing.id },
        });
        return {
            found: true as const,
            order: latest ?? existing,
            transitioned: false,
        };
    }

    return {
        found: true as const,
        order: {
            ...existing,
            status: OrderStatus.PAID,
            razorpayPaymentId: params.razorpayPaymentId,
        },
        transitioned: true,
    };
}

export type FulfillOrderResult =
    | {
          outcome: "fulfilled";
          status: typeof OrderStatus.PROCESSING;
          printroveOrderId: string | null;
          fulfillmentError: null;
      }
    | {
          outcome: "transient_failure";
          status: typeof OrderStatus.PAID;
          printroveOrderId: null;
          fulfillmentError: string;
      }
    | {
          outcome: "permanent_failure";
          status: typeof OrderStatus.FULFILLMENT_FAILED;
          printroveOrderId: null;
          fulfillmentError: string;
      };

/**
 * Executes Printrove fulfillment for an order that has already been claimed
 * into `PROCESSING` status by the QStash worker.
 *
 * - On success: persists `printroveOrderId` and keeps status `PROCESSING`.
 * - On transient error (5xx / 429 / network / timeout): resets status back to `PAID`
 *   so the next QStash retry can re-claim it cleanly.
 * - On permanent error (4xx validation / missing design): transitions to `FULFILLMENT_FAILED`.
 */
export async function fulfillOrder(orderId: string): Promise<FulfillOrderResult> {
    try {
        const order = await prisma.order.findUnique({
            where: { id: orderId },
            include: {
                design: {
                    select: {
                        imageUrl: true,
                        prompt: true,
                    },
                },
            },
        });

        if (!order) {
            throw new Error("Order not found — cannot fulfill.");
        }

        if (!order.variantId) {
            throw new Error("Order has no variant ID — cannot fulfill.");
        }

        const hasFront = order.frontDimensions !== null;
        const hasBack = order.backDimensions !== null;
        const isPlainGarment = !hasFront && !hasBack;

        if (!isPlainGarment && !order.design?.imageUrl) {
            throw new Error("Design image not found — cannot fulfill order.");
        }

        const token = await getPrintroveToken();
        const designName = `WMI-${order.id.slice(-8)}`;

        let printroveFrontId: number | null =
            order.printroveFrontDesignId ?? (hasFront ? order.printroveDesignId : null);
        let printroveBackId: number | null =
            order.printroveBackDesignId ?? (hasBack && !hasFront ? order.printroveDesignId : null);

        const designConfig: {
            front?: PrintroveSidePlacement;
            back?: PrintroveSidePlacement;
        } = {};

        const defaultDims: PrintDimensionsJson = {
            width: PRINTROVE_PRINT_WIDTH,
            height: PRINTROVE_PRINT_HEIGHT,
            top: 0,
            left: 0,
        };

        if (!isPlainGarment && order.design?.imageUrl) {
            if (hasFront) {
                if (!printroveFrontId) {
                    const uploaded = await uploadDesignFromUrl(
                        token,
                        order.design.imageUrl,
                        `${designName}-F`
                    );
                    printroveFrontId = uploaded.id;
                }
                designConfig.front = {
                    id: printroveFrontId,
                    dimensions:
                        (order.frontDimensions as unknown as PrintDimensionsJson) ??
                        defaultDims,
                };
            }

            if (hasBack) {
                if (!printroveBackId) {
                    if (printroveFrontId) {
                        printroveBackId = printroveFrontId;
                    } else {
                        const uploaded = await uploadDesignFromUrl(
                            token,
                            order.design.imageUrl,
                            `${designName}-B`
                        );
                        printroveBackId = uploaded.id;
                    }
                }
                designConfig.back = {
                    id: printroveBackId,
                    dimensions:
                        (order.backDimensions as unknown as PrintDimensionsJson) ??
                        defaultDims,
                };
            }
        }

        const printroveOrder = await createPrintroveOrder(token, {
            referenceNumber: `WMI-${order.id}`,
            variantId: order.variantId,
            retailPrice: order.amount,
            isPlain: isPlainGarment,
            design: isPlainGarment ? undefined : designConfig,
            designId: printroveFrontId || printroveBackId || undefined,
            customerName: order.customerName ?? "Customer",
            email: undefined,
            phone: order.phone ?? "",
            addressLine1: order.addressLine1 ?? "",
            city: order.city ?? "",
            state: order.state ?? "",
            pincode: order.pincode ?? "",
        });

        const printroveOrderId =
            printroveOrder?.data?.id?.toString() ??
            printroveOrder?.order?.id?.toString() ??
            printroveOrder?.id?.toString() ??
            null;

        await prisma.order.update({
            where: { id: order.id },
            data: {
                printroveOrderId,
                printroveDesignId: printroveFrontId || printroveBackId,
                printroveFrontDesignId: printroveFrontId,
                printroveBackDesignId: printroveBackId,
                printroveStatus: "PROCESSING",
                fulfillmentError: null,
            },
        });

        return {
            outcome: "fulfilled",
            status: OrderStatus.PROCESSING,
            printroveOrderId,
            fulfillmentError: null,
        };
    } catch (err) {
        const fulfillmentError =
            err instanceof Error
                ? err.message
                : "Unknown Printrove fulfillment error";

        const transient = isTransientFulfillmentError(err);
        console.error(
            `[Printrove Fulfillment ${transient ? "Transient" : "Permanent"} Error]`,
            fulfillmentError
        );

        if (transient) {
            // Reset to PAID so QStash's next retry can claim PAID -> PROCESSING again
            await transition(orderId, OrderStatus.PROCESSING, OrderStatus.PAID, {
                fulfillmentError,
            });
            return {
                outcome: "transient_failure",
                status: OrderStatus.PAID,
                printroveOrderId: null,
                fulfillmentError,
            };
        }

        // Permanent 4xx error: stop retrying and mark FULFILLMENT_FAILED
        await transition(
            orderId,
            OrderStatus.PROCESSING,
            OrderStatus.FULFILLMENT_FAILED,
            { fulfillmentError }
        );
        return {
            outcome: "permanent_failure",
            status: OrderStatus.FULFILLMENT_FAILED,
            printroveOrderId: null,
            fulfillmentError,
        };
    }
}
