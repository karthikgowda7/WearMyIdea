"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";

// ── Types ─────────────────────────────────────────────────────────────────────
interface OrderItem {
    id: string;
    amount: number;
    status: string;
    createdAt: string;
    color?: string;
    size?: string;
    printroveOrderId?: string;
    trackingNumber?: string;
    printroveStatus?: string;
    design: {
        prompt: string;
        imageUrl?: string;
    };
}

// ── Status Badge Component ────────────────────────────────────────────────────
function StatusBadge({ status, label }: { status?: string; label: string }) {
    return (
        <span className="inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-700">
            <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-blue-600"></span>
            {label}
        </span>
    );
}

// ── Orders Page ───────────────────────────────────────────────────────────────
export default function OrdersPage() {
    const [orders, setOrders] = useState<OrderItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        fetchOrders();
    }, []);

    async function fetchOrders() {
        try {
            const res = await fetch("/api/orders");
            const data = await res.json();

            if (!res.ok) {
                throw new Error(data?.error || "Failed to load orders");
            }

            setOrders(Array.isArray(data) ? data : []);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load orders");
        } finally {
            setLoading(false);
        }
    }

    // Date formatting helper
    function formatDate(dateString: string) {
        return new Date(dateString).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
        });
    }

    return (
        <main className="min-h-screen bg-gray-50">
            {/* ── Nav ── */}
            <nav className="sticky top-0 z-40 border-b border-gray-100 bg-white/80 backdrop-blur-md">
                <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3">
                    <Link href="/studio" className="text-lg font-bold tracking-tight text-gray-900">
                        WearMyIdea
                    </Link>
                    <div className="flex items-center gap-6">
                        <Link href="/studio" className="text-sm font-medium text-gray-500 transition hover:text-gray-900">
                            Studio
                        </Link>
                        <Link href="/orders" className="text-sm font-medium text-gray-900">
                            My Orders
                        </Link>
                        <Link href="/profile" className="text-sm font-medium text-gray-500 transition hover:text-gray-900">
                            Profile
                        </Link>
                        <UserButton />
                    </div>
                </div>
            </nav>

            {/* ── Body ── */}
            <div className="mx-auto max-w-4xl px-6 py-12">
                <div className="mb-8">
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900">My Orders</h1>
                    <p className="mt-1 text-sm text-gray-500">
                        Track your print-on-demand custom apparel orders and production status.
                    </p>
                </div>

                {loading ? (
                    <div className="mt-20 flex justify-center">
                        <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-200 border-t-black" />
                    </div>
                ) : error ? (
                    <div className="rounded-xl border border-red-100 bg-red-50 p-6 text-center text-sm text-red-600">
                        {error}
                    </div>
                ) : orders.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-gray-200 bg-white p-12 text-center shadow-sm">
                        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-xl">
                            🛍️
                        </div>
                        <h2 className="text-base font-semibold text-gray-900">No orders yet</h2>
                        <p className="mt-1 max-w-sm text-sm text-gray-500">
                            You haven't ordered any custom t-shirts yet. Turn your ideas into wearable art today!
                        </p>
                        <Link
                            href="/studio"
                            className="mt-6 inline-flex items-center justify-center rounded-lg bg-black px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-gray-800"
                        >
                            Start Designing →
                        </Link>
                    </div>
                ) : (
                    <div className="space-y-4">
                        {orders.map((order) => (
                            <div
                                key={order.id}
                                className="flex flex-col gap-6 rounded-xl border border-gray-200 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between"
                            >
                                {/* Left: Design Thumbnail & Details */}
                                <div className="flex items-start gap-4 sm:items-center">
                                    <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg border border-gray-100 bg-gray-50">
                                        {order.design?.imageUrl ? (
                                            <img
                                                src={order.design.imageUrl}
                                                alt="Design artwork"
                                                className="h-full w-full object-cover"
                                            />
                                        ) : (
                                            <div className="flex h-full w-full items-center justify-center text-xs text-gray-400">
                                                No Image
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <div className="flex items-center gap-2 text-xs text-gray-400">
                                            <span>Order #{order.id.slice(-8).toUpperCase()}</span>
                                            <span>·</span>
                                            <span>{formatDate(order.createdAt)}</span>
                                        </div>
                                        <p className="mt-1 line-clamp-2 text-sm font-medium text-gray-900">
                                            "{order.design?.prompt || "Custom T-Shirt Design"}"
                                        </p>
                                        <div className="mt-2 flex items-center gap-3 text-xs text-gray-600">
                                            <span className="font-semibold text-black">
                                                {order.color || "T-Shirt"}
                                            </span>
                                            <span>·</span>
                                            <span>Size: <strong className="text-black">{order.size || "M"}</strong></span>
                                        </div>
                                    </div>
                                </div>

                                {/* Right: Status & Price */}
                                <div className="flex flex-row items-center justify-between gap-6 border-t border-gray-100 pt-4 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
                                    <div className="text-right">
                                        <span className="block text-base font-bold text-gray-900">
                                            ₹{order.amount}
                                        </span>
                                        <span className="inline-block mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase bg-green-50 text-green-700 border border-green-200">
                                            {order.status || "PAID"}
                                        </span>
                                    </div>

                                    <div className="flex flex-col items-end gap-1">
                                        {order.trackingNumber ? (
                                            <span className="text-xs font-semibold text-gray-900">
                                                Tracking: <span className="font-mono text-blue-600">{order.trackingNumber}</span>
                                            </span>
                                        ) : order.printroveStatus ? (
                                            <StatusBadge label={order.printroveStatus} />
                                        ) : (
                                            <StatusBadge label="In Production" />
                                        )}
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </main>
    );
}
