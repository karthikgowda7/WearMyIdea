import crypto from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import {
    getPrintroveToken,
    uploadDesignFromUrl,
    createPrintroveOrder,
} from "@/lib/printrove";

/**
 * POST /api/verify-payment
 *
 * 1. Verify the Razorpay payment signature
 * 2. Save the order to the database
 * 3. Attempt Printrove fulfillment (design upload → order creation)
 * 4. If Printrove fails (e.g. insufficient credits), save the error but still
 *    return success for the payment — fulfillment can be retried later.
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

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            designId,
            amount,
            shipping,
            color,
            size,
            variantId,
            frontPlacement,
            backPlacement,
        } = await req.json();

        /* ── Verify Razorpay signature ── */
        const expectedSignature = crypto
            .createHmac(
                "sha256",
                process.env.RAZORPAY_KEY_SECRET!
            )
            .update(
                `${razorpay_order_id}|${razorpay_payment_id}`
            )
            .digest("hex");

        const isValid =
            expectedSignature === razorpay_signature;

        if (!isValid) {
            return NextResponse.json(
                { success: false },
                { status: 400 }
            );
        }

        /* ── Save order to DB ── */
        const order = await prisma.order.create({
            data: {
                userId,
                designId,
                frontDesignId: frontPlacement?.enabled ? (frontPlacement.designId || designId) : null,
                backDesignId: backPlacement?.enabled ? (backPlacement.designId || designId) : null,
                frontDimensions: frontPlacement?.enabled ? frontPlacement.dimensions : null,
                backDimensions: backPlacement?.enabled ? backPlacement.dimensions : null,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                amount,
                status: "PAID",
                customerName: shipping.customerName,
                phone: shipping.phone,
                addressLine1: shipping.addressLine1,
                city: shipping.city,
                state: shipping.state,
                pincode: shipping.pincode,
                color,
                size,
                variantId,
            },
        });

        /* ── Attempt Printrove fulfillment ── */
        let fulfillmentError: string | null = null;

        try {
            // 1. Fetch the design to get its Cloudinary image URL
            const design =
                await prisma.design.findUnique({
                    where: { id: designId },
                    select: {
                        imageUrl: true,
                        prompt: true,
                    },
                });

            if (!design?.imageUrl) {
                throw new Error(
                    "Design image not found — cannot fulfill order."
                );
            }

            // 2. Authenticate with Printrove (uses cached token)
            const token = await getPrintroveToken();

            // 3. Upload designs to Printrove for enabled sides
            const designName = `WMI-${order.id.slice(-8)}`;
            let printroveFrontId: number | null = null;
            let printroveBackId: number | null = null;
            const designConfig: { front?: any; back?: any } = {};

            if (!frontPlacement?.enabled && !backPlacement?.enabled) {
                // Legacy / default: front print at full dimensions
                const printroveDesign = await uploadDesignFromUrl(token, design.imageUrl, `${designName}-F`);
                printroveFrontId = printroveDesign.id;
                designConfig.front = {
                    id: printroveDesign.id,
                    dimensions: { width: 4680, height: 5880, top: 0, left: 0 },
                };
            } else {
                if (frontPlacement?.enabled) {
                    const pFront = await uploadDesignFromUrl(token, design.imageUrl, `${designName}-F`);
                    printroveFrontId = pFront.id;
                    designConfig.front = {
                        id: pFront.id,
                        dimensions: frontPlacement.dimensions || { width: 4680, height: 5880, top: 0, left: 0 },
                    };
                }
                if (backPlacement?.enabled) {
                    // Reuse uploaded front image ID if same design URL, otherwise upload
                    if (printroveFrontId) {
                        printroveBackId = printroveFrontId;
                    } else {
                        const pBack = await uploadDesignFromUrl(token, design.imageUrl, `${designName}-B`);
                        printroveBackId = pBack.id;
                    }
                    designConfig.back = {
                        id: printroveBackId,
                        dimensions: backPlacement.dimensions || { width: 4680, height: 5880, top: 0, left: 0 },
                    };
                }
            }

            console.log(
                `[Printrove] Design configured: frontId=${printroveFrontId}, backId=${printroveBackId}`
            );

            // 4. Create the fulfillment order on Printrove
            //    retail_price = Order.amount (the customer-charged price)
            const printroveOrder =
                await createPrintroveOrder(token, {
                    referenceNumber: `WMI-${order.id}`,
                    variantId: variantId,
                    retailPrice: amount,
                    design: designConfig,
                    designId: printroveFrontId || printroveBackId || undefined,
                    customerName:
                        shipping.customerName,
                    email: undefined,
                    phone: shipping.phone,
                    addressLine1:
                        shipping.addressLine1,
                    city: shipping.city,
                    state: shipping.state,
                    pincode: shipping.pincode,
                });

            // 5. Extract the Printrove order ID from the response
            const printroveOrderId =
                printroveOrder?.data?.id?.toString() ??
                printroveOrder?.order?.id?.toString() ??
                printroveOrder?.id?.toString() ??
                null;

            console.log(
                `[Printrove] Order created: id=${printroveOrderId}`
            );

            // 6. Update our DB with Printrove details
            await prisma.order.update({
                where: { id: order.id },
                data: {
                    printroveOrderId: printroveOrderId,
                    printroveDesignId: printroveFrontId || printroveBackId,
                    printroveFrontDesignId: printroveFrontId,
                    printroveBackDesignId: printroveBackId,
                    printroveStatus: "PROCESSING",
                    status: "PROCESSING",
                    fulfillmentError: null,
                },
            });
        } catch (err) {
            // Fulfillment failed — but payment succeeded.
            // Save the error so it can be retried later.
            fulfillmentError =
                err instanceof Error
                    ? err.message
                    : "Unknown Printrove fulfillment error";

            console.error(
                "[Printrove Fulfillment Error]",
                fulfillmentError
            );

            await prisma.order.update({
                where: { id: order.id },
                data: {
                    status: "FULFILLMENT_FAILED",
                    fulfillmentError,
                },
            });
        }

        /* ── Response ── */
        return NextResponse.json({
            success: true,
            order: {
                id: order.id,
                status: fulfillmentError
                    ? "FULFILLMENT_FAILED"
                    : "PROCESSING",
            },
            // Pass the Printrove error to the frontend so it can display it
            fulfillmentError,
        });
    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { success: false },
            { status: 500 }
        );
    }
}