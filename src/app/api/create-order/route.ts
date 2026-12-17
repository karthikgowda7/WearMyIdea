import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { razorpay } from "@/lib/razorpay";
import { calculatePrice } from "@/lib/pricing";
import { resolveVariantId } from "@/lib/printrove-variants";
import { paymentLimiter, checkLimit } from "@/lib/rateLimit";

const dimensionsSchema = z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    top: z.number().int().min(0),
    left: z.number().int().min(0),
});

const placementSchema = z
    .object({
        enabled: z.boolean(),
        designId: z.string().min(1).optional(),
        dimensions: dimensionsSchema,
    })
    .nullable()
    .optional();

const createOrderSchema = z.object({
    designId: z.string().min(1, "designId is required"),
    color: z.enum(["White", "Black"]),
    size: z.enum(["S", "M", "L", "XL"]),
    frontPlacement: placementSchema,
    backPlacement: placementSchema,
    shipping: z.object({
        customerName: z.string().trim().min(1, "Customer name is required"),
        phone: z.string().trim().min(1, "Phone is required"),
        addressLine1: z.string().trim().min(1, "Address is required"),
        city: z.string().trim().min(1, "City is required"),
        state: z.string().trim().min(1, "State is required"),
        pincode: z.string().trim().min(1, "Pincode is required"),
    }),
});

/**
 * POST /api/create-order
 *
 * 1. Authenticates the caller and resolves their DB User row.
 * 2. Validates the payload with Zod (any client-supplied `amount` is ignored).
 * 3. Verifies ownership of all referenced Design records.
 * 4. Computes the authoritative price on the server via `calculatePrice`.
 * 5. Creates the Razorpay order and persists our `Order` row in `CREATED` state.
 */
export async function POST(req: Request) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const limit = await checkLimit(paymentLimiter, userId);
        if (!limit.ok) {
            return NextResponse.json(
                { error: "Too many requests" },
                { status: 429, headers: limit.headers }
            );
        }

        const body = await req.json();
        const parsed = createOrderSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { error: "Invalid request payload", details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const {
            designId,
            color,
            size,
            frontPlacement,
            backPlacement,
            shipping,
        } = parsed.data;

        const dbUser = await prisma.user.findUnique({
            where: { clerkId: userId },
        });

        if (!dbUser) {
            return NextResponse.json({ error: "User not found" }, { status: 404 });
        }

        // Verify ownership of the primary design and any side-specific designs
        const hasFront = Boolean(frontPlacement?.enabled);
        const hasBack = Boolean(backPlacement?.enabled);
        const frontDesignId = hasFront ? (frontPlacement?.designId ?? designId) : null;
        const backDesignId = hasBack ? (backPlacement?.designId ?? designId) : null;

        const designIdsToCheck = Array.from(
            new Set([designId, frontDesignId, backDesignId].filter((id): id is string => Boolean(id)))
        );

        const designs = await prisma.design.findMany({
            where: { id: { in: designIdsToCheck } },
            select: { id: true, userId: true },
        });

        if (designs.length !== designIdsToCheck.length) {
            return NextResponse.json({ error: "Design not found" }, { status: 404 });
        }

        if (designs.some((d) => d.userId !== dbUser.id)) {
            return NextResponse.json(
                { error: "Forbidden — design does not belong to you" },
                { status: 403 }
            );
        }

        // Server-authoritative variant and price calculation
        const variantId = resolveVariantId(color, size);
        const serverAmount = calculatePrice({ hasFront, hasBack });

        const razorpayOrder = await razorpay.orders.create({
            amount: serverAmount * 100,
            currency: "INR",
            receipt: `receipt_${Date.now()}`,
            notes: {
                designId,
                userId: dbUser.id,
            },
        });

        const order = await prisma.order.create({
            data: {
                userId: dbUser.id,
                designId,
                frontDesignId,
                backDesignId,
                frontDimensions: hasFront ? frontPlacement!.dimensions : undefined,
                backDimensions: hasBack ? backPlacement!.dimensions : undefined,
                razorpayOrderId: razorpayOrder.id,
                amount: serverAmount,
                status: OrderStatus.CREATED,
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

        return NextResponse.json({
            ...razorpayOrder,
            orderId: order.id,
            serverAmount,
        });
    } catch (error) {
        console.error("[create-order]", error);
        return NextResponse.json(
            { error: "Failed to create order" },
            { status: 500 }
        );
    }
}
