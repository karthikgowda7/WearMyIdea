import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { transition } from "@/lib/orderState";
import {
    getPrintroveToken,
    uploadDesignFromUrl,
    createPrintroveOrder,
    PrintroveSidePlacement,
} from "@/lib/printrove";
import { PRINTROVE_PRINT_WIDTH, PRINTROVE_PRINT_HEIGHT } from "@/lib/printrove-variants";

interface PrintDimensionsJson {
    width: number;
    height: number;
    top: number;
    left: number;
}

/**
 * Atomically marks a CREATED order as PAID and records `razorpayPaymentId`.
 *
 * Idempotent: if the order is already PAID or beyond (e.g. a concurrent
 * webhook + verify-payment call), `transitioned` is `false` so the caller
 * knows NOT to trigger duplicate fulfillment.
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
        { razorpayPaymentId: params.razorpayPaymentId }
    );

    if (!won) {
        // Another concurrent request (webhook or verify-payment) won the race.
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

/**
 * Runs Printrove fulfillment (design upload -> Printrove order creation) in an
 * isolated error block.
 *
 * - `expectedStatus` is `PAID` on initial checkout, or `PROCESSING` when
 *   `retry-fulfillment` already claimed the order atomically.
 * - On failure, transitions the order to `FULFILLMENT_FAILED` and persists
 *   `fulfillmentError` so it can be retried safely later.
 */
export async function fulfillOrder(
    orderId: string,
    expectedStatus: OrderStatus = OrderStatus.PAID
): Promise<{
    status: OrderStatus;
    printroveOrderId: string | null;
    fulfillmentError: string | null;
}> {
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
                        // Reuse already-uploaded design ID for the same artwork URL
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

        const metadata = {
            printroveOrderId,
            printroveDesignId: printroveFrontId || printroveBackId,
            printroveFrontDesignId: printroveFrontId,
            printroveBackDesignId: printroveBackId,
            printroveStatus: "PROCESSING",
            fulfillmentError: null,
        };

        if (expectedStatus === OrderStatus.PAID) {
            await transition(
                order.id,
                OrderStatus.PAID,
                OrderStatus.PROCESSING,
                metadata
            );
        } else {
            // Retry already claimed `FULFILLMENT_FAILED -> PROCESSING` atomically.
            await prisma.order.update({
                where: { id: order.id },
                data: metadata,
            });
        }

        return {
            status: OrderStatus.PROCESSING,
            printroveOrderId,
            fulfillmentError: null,
        };
    } catch (err) {
        const fulfillmentError =
            err instanceof Error
                ? err.message
                : "Unknown Printrove fulfillment error";

        console.error("[Printrove Fulfillment Error]", fulfillmentError);

        await transition(
            orderId,
            expectedStatus,
            OrderStatus.FULFILLMENT_FAILED,
            { fulfillmentError }
        );

        return {
            status: OrderStatus.FULFILLMENT_FAILED,
            printroveOrderId: null,
            fulfillmentError,
        };
    }
}
