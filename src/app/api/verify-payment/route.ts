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

            // 3. Upload the design image to Printrove
            const designName = `WMI-${order.id.slice(-8)}`;
            const printroveDesign =
                await uploadDesignFromUrl(
                    token,
                    design.imageUrl,
                    designName
                );

            console.log(
                `[Printrove] Design uploaded: id=${printroveDesign.id}, name=${printroveDesign.name}`
            );

            // 4. Create the fulfillment order on Printrove
            //    retail_price = Order.amount (the customer-charged price, e.g. 499)
            const printroveOrder =
                await createPrintroveOrder(token, {
                    referenceNumber: `WMI-${order.id}`,
                    designId: printroveDesign.id,
                    variantId: variantId,
                    retailPrice: amount, // ← customer-charged price from Order.amount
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
                    printroveDesignId:
                        printroveDesign.id,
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