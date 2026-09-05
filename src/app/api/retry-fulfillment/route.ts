import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import {
    getPrintroveToken,
    uploadDesignFromUrl,
    createPrintroveOrder,
    PrintroveSidePlacement,
} from "@/lib/printrove";

/**
 * POST /api/retry-fulfillment
 *
 * Retries Printrove fulfillment for a FULFILLMENT_FAILED order.
 *
 * Guards:
 * - Auth: Only the order's owner (matched via Clerk userId) can retry.
 * - Idempotency: If the order already has a printroveOrderId, it means
 *   fulfillment already succeeded — reject the retry to prevent duplicates.
 */
export async function POST(req: Request) {
    try {
        /* ── Auth ── */
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const { orderId } = await req.json();

        if (!orderId) {
            return NextResponse.json(
                { error: "orderId is required" },
                { status: 400 }
            );
        }

        /* ── Fetch order ── */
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
            return NextResponse.json(
                { error: "Order not found" },
                { status: 404 }
            );
        }

        /* ── Ownership check ── */
        // Only the order's owner can retry fulfillment.
        if (order.userId !== userId) {
            return NextResponse.json(
                {
                    error: "Forbidden — you can only retry your own orders",
                },
                { status: 403 }
            );
        }

        /* ── Idempotency guard ── */
        // If Printrove already accepted the order, don't create a duplicate.
        if (order.printroveOrderId) {
            return NextResponse.json(
                {
                    error: `This order has already been fulfilled (Printrove Order: ${order.printroveOrderId}). Cannot retry.`,
                },
                { status: 409 }
            );
        }

        /* ── Validate state ── */
        if (order.status !== "FULFILLMENT_FAILED") {
            return NextResponse.json(
                {
                    error: `Cannot retry — order status is "${order.status}", expected "FULFILLMENT_FAILED".`,
                },
                { status: 400 }
            );
        }

        if (!order.design?.imageUrl) {
            return NextResponse.json(
                {
                    error: "Design image not found — cannot fulfill order.",
                },
                { status: 400 }
            );
        }

        if (!order.variantId) {
            return NextResponse.json(
                {
                    error: "Order has no variant ID — cannot fulfill.",
                },
                { status: 400 }
            );
        }

        /* ── Attempt Printrove fulfillment ── */
        try {
            const token = await getPrintroveToken();

            // Upload designs or reuse existing Printrove design IDs for front/back
            let printroveFrontId = order.printroveFrontDesignId || ((order.frontDimensions || !order.backDimensions) ? order.printroveDesignId : null);
            let printroveBackId = order.printroveBackDesignId || ((order.backDimensions && !order.frontDimensions) ? order.printroveDesignId : null);
            const designConfig: { front?: PrintroveSidePlacement; back?: PrintroveSidePlacement } = {};
            const designName = `WMI-${order.id.slice(-8)}`;

            if (order.frontDimensions !== null || (!order.backDimensions && order.frontDimensions === null)) {
                if (!printroveFrontId) {
                    const uploaded = await uploadDesignFromUrl(token, order.design.imageUrl, `${designName}-F`);
                    printroveFrontId = uploaded.id;
                    console.log(`[Printrove Retry] Front Design uploaded: id=${printroveFrontId}`);
                }
                designConfig.front = {
                    id: printroveFrontId,
                    dimensions: (order.frontDimensions as unknown as PrintroveSidePlacement["dimensions"]) || { width: 4680, height: 5880, top: 0, left: 0 },
                };
            }

            if (order.backDimensions !== null) {
                if (!printroveBackId) {
                    if (printroveFrontId) {
                        printroveBackId = printroveFrontId;
                    } else {
                        const uploaded = await uploadDesignFromUrl(token, order.design.imageUrl, `${designName}-B`);
                        printroveBackId = uploaded.id;
                        console.log(`[Printrove Retry] Back Design uploaded: id=${printroveBackId}`);
                    }
                }
                designConfig.back = {
                    id: printroveBackId,
                    dimensions: (order.backDimensions as unknown as PrintroveSidePlacement["dimensions"]) || { width: 4680, height: 5880, top: 0, left: 0 },
                };
            }

            // Create order
            const printroveOrder =
                await createPrintroveOrder(token, {
                    referenceNumber: `WMI-${order.id}`,
                    variantId: order.variantId,
                    retailPrice: order.amount,
                    design: designConfig,
                    designId: printroveFrontId || printroveBackId || undefined,
                    customerName:
                        order.customerName ?? "Customer",
                    phone: order.phone ?? "",
                    addressLine1:
                        order.addressLine1 ?? "",
                    city: order.city ?? "",
                    state: order.state ?? "",
                    pincode: order.pincode ?? "",
                });

            const printroveOrderId =
                printroveOrder?.data?.id?.toString() ??
                printroveOrder?.order?.id?.toString() ??
                printroveOrder?.id?.toString() ??
                null;

            console.log(
                `[Printrove Retry] Order created: id=${printroveOrderId}`
            );

            // Update DB
            await prisma.order.update({
                where: { id: order.id },
                data: {
                    printroveOrderId,
                    printroveDesignId: printroveFrontId || printroveBackId,
                    printroveFrontDesignId: printroveFrontId,
                    printroveBackDesignId: printroveBackId,
                    printroveStatus: "PROCESSING",
                    status: "PROCESSING",
                    fulfillmentError: null,
                },
            });

            return NextResponse.json({
                success: true,
                message:
                    "Fulfillment retried successfully!",
                printroveOrderId,
            });
        } catch (err) {
            const errorMsg =
                err instanceof Error
                    ? err.message
                    : "Unknown Printrove error";

            console.error(
                "[Printrove Retry Error]",
                errorMsg
            );

            // Update the error message but keep status as FULFILLMENT_FAILED
            await prisma.order.update({
                where: { id: order.id },
                data: {
                    fulfillmentError: errorMsg,
                },
            });

            return NextResponse.json(
                {
                    success: false,
                    error: errorMsg,
                },
                { status: 502 }
            );
        }
    } catch (error) {
        console.error("[retry-fulfillment]", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
