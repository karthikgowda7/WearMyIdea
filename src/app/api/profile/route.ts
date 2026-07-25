import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";

// ── GET /api/profile ──────────────────────────────────────────────────────────
export async function GET() {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const clerkUser = await currentUser();
        const email = clerkUser?.emailAddresses[0]?.emailAddress ?? null;

        // Guarantee the user row exists (safe for first-time visitors)
        const user = await prisma.user.upsert({
            where: { clerkId: userId },
            update: {},
            create: { clerkId: userId, email },
        });

        // Always return the Clerk email alongside the DB row
        return NextResponse.json({ ...user, email: email ?? user.email });
    } catch (err) {
        console.error("[PROFILE_GET]", err);
        return NextResponse.json({ error: "Failed to load profile" }, { status: 500 });
    }
}

// ── PUT /api/profile ──────────────────────────────────────────────────────────
export async function PUT(req: Request) {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const { name, phone, addressLine1, city, state, pincode } = await req.json();

        if (phone && !/^\d{10}$/.test(String(phone).trim())) {
            return NextResponse.json({ error: "Phone must be exactly 10 digits." }, { status: 422 });
        }
        if (pincode && !/^\d{6}$/.test(String(pincode).trim())) {
            return NextResponse.json({ error: "Pincode must be exactly 6 digits." }, { status: 422 });
        }

        // upsert so save never fails even if GET was somehow skipped
        const user = await prisma.user.upsert({
            where: { clerkId: userId },
            create: {
                clerkId: userId,
                name:         name?.trim()         || null,
                phone:        phone?.trim()        || null,
                addressLine1: addressLine1?.trim() || null,
                city:         city?.trim()         || null,
                state:        state?.trim()        || null,
                pincode:      pincode?.trim()      || null,
            },
            update: {
                name:         name?.trim()         || null,
                phone:        phone?.trim()        || null,
                addressLine1: addressLine1?.trim() || null,
                city:         city?.trim()         || null,
                state:        state?.trim()        || null,
                pincode:      pincode?.trim()      || null,
            },
        });

        return NextResponse.json(user);
    } catch (err) {
        console.error("[PROFILE_PUT]", err);
        return NextResponse.json({ error: "Failed to save profile" }, { status: 500 });
    }
}
