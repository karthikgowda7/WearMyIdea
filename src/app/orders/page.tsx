"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import OrderMockupModal from "@/components/OrderMockupModal";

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
    fulfillmentError?: string;
    design: {
        prompt: string;
        imageUrl?: string;
    };
}

// ── Status Badge Component ────────────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
    let bgClass = "bg-gray-100 text-gray-700";
    let dotClass = "bg-blue-600";

    switch (status) {
        case "CREATED":
            bgClass = "bg-gray-100 text-gray-700 border border-gray-200";
            dotClass = "bg-gray-400";
            break;
        case "PROCESSING":
            bgClass = "bg-green-50 text-green-700 border border-green-200";
            dotClass = "bg-green-500";
            break;
        case "PAID":
            bgClass = "bg-blue-50 text-blue-700 border border-blue-200";
            dotClass = "bg-blue-500";
            break;
        case "FULFILLMENT_FAILED":
            bgClass = "bg-red-50 text-red-700 border border-red-200";
            dotClass = "bg-red-500";
            break;
        case "SHIPPED":
            bgClass = "bg-purple-50 text-purple-700 border border-purple-200";
            dotClass = "bg-purple-500";
            break;
        case "DELIVERED":
            bgClass = "bg-emerald-50 text-emerald-700 border border-emerald-200";
            dotClass = "bg-emerald-500";
            break;
    }

    const displayLabel =
        status === "CREATED"
            ? "Awaiting Payment"
            : status === "FULFILLMENT_FAILED"
              ? "Fulfillment Failed"
              : status === "PROCESSING"
                ? "In Production"
                : status;

    return (
        <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${bgClass}`}
        >
            <span className={`mr-1.5 h-1.5 w-1.5 rounded-full ${dotClass}`}></span>
            {displayLabel}
        </span>
    );
}

// ── Order Progress Tracker ───────────────────────────────────────────────────
function OrderProgressTracker({
    status,
    trackingNumber,
}: {
    status: string;
    trackingNumber?: string;
}) {
    if (status === "FULFILLMENT_FAILED" || status === "CREATED") return null;

    let currentStep = 1;
    if (status === "PROCESSING") currentStep = 2;
    if (status === "SHIPPED") currentStep = 3;
    if (status === "DELIVERED") currentStep = 4;

    const steps = [
        { label: "Order Placed", desc: "Payment Confirmed" },
        { label: "Printing & Production", desc: "Printrove Fulfilling" },
        { label: "Dispatched", desc: trackingNumber ? `AWB: ${trackingNumber}` : "In Transit" },
        { label: "Delivered", desc: "Package Received" },
    ];

    return (
        <div className="border-t border-gray-100 bg-gray-50/50 px-6 py-4">
            <div className="flex items-center justify-between">
                {steps.map((step, idx) => {
                    const stepNum = idx + 1;
                    const isPassed = stepNum < currentStep;
                    const isCurrent = stepNum === currentStep;

                    return (
                        <div
                            key={step.label}
                            className="relative flex flex-1 flex-col items-center text-center"
                        >
                            {/* Connecting Line */}
                            {idx > 0 && (
                                <div
                                    className={`absolute left-[-50%] top-3.5 h-[2px] w-full -translate-y-1/2 ${
                                        stepNum <= currentStep
                                            ? "bg-emerald-500"
                                            : "bg-gray-200"
                                    }`}
                                />
                            )}

                            {/* Circle Indicator */}
                            <div
                                className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-all ${
                                    isPassed
                                        ? "bg-emerald-500 text-white"
                                        : isCurrent
                                          ? "bg-black text-white ring-4 ring-black/10"
                                          : "bg-gray-200 text-gray-400"
                                }`}
                            >
                                {isPassed ? "✓" : stepNum}
                            </div>

                            {/* Label */}
                            <span
                                className={`mt-2 text-xs font-semibold ${
                                    isCurrent
                                        ? "text-gray-900"
                                        : isPassed
                                          ? "text-emerald-700"
                                          : "text-gray-400"
                                }`}
                            >
                                {step.label}
                            </span>
                            <span className="hidden text-[11px] text-gray-500 sm:inline">
                                {step.desc}
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

// ── Orders Page ───────────────────────────────────────────────────────────────
export default function OrdersPage() {
    const [orders, setOrders] = useState<OrderItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);
    const [retryMessage, setRetryMessage] = useState<{
        type: "success" | "error";
        text: string;
    } | null>(null);

    // Mockup modal state
    const [selectedMockupOrder, setSelectedMockupOrder] = useState<OrderItem | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);

    function handleOpenMockup(order: OrderItem) {
        setSelectedMockupOrder(order);
        setIsModalOpen(true);
    }

    const fetchOrders = useCallback(async () => {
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
    }, []);

    useEffect(() => {
        fetchOrders();
    }, [fetchOrders]);

    async function handleRetryFulfillment(orderId: string) {
        setRetryingOrderId(orderId);
        setRetryMessage(null);

        try {
            const res = await fetch("/api/retry-fulfillment", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderId }),
            });

            const data = await res.json();

            if (res.ok && data.success) {
                setRetryMessage({
                    type: "success",
                    text: "Fulfillment retried successfully! Your order is now being processed.",
                });
                // Refresh orders to reflect the new status
                await fetchOrders();
            } else {
                setRetryMessage({
                    type: "error",
                    text: data.error || "Retry failed. Please try again later.",
                });
            }
        } catch {
            setRetryMessage({
                type: "error",
                text: "Network error — could not retry. Please try again.",
            });
        } finally {
            setRetryingOrderId(null);
            // Clear retry message after 8 seconds
            setTimeout(() => setRetryMessage(null), 8000);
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

            {/* ── Retry notification banner ── */}
            {retryMessage && (
                <div
                    className={`border-b px-6 py-3 text-center text-sm font-medium ${
                        retryMessage.type === "success"
                            ? "border-green-100 bg-green-50 text-green-700"
                            : "border-red-100 bg-red-50 text-red-700"
                    }`}
                >
                    {retryMessage.text}
                    <button
                        onClick={() => setRetryMessage(null)}
                        className="ml-3 text-xs opacity-60 hover:opacity-100"
                    >
                        ✕
                    </button>
                </div>
            )}

            {/* ── Body ── */}
            <div className="mx-auto max-w-4xl px-6 py-12">
                <div className="mb-8">
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900">My Orders</h1>
                    <p className="mt-1 text-sm text-gray-500">
                        Track your print-on-demand custom apparel orders and preview production mockups.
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
                            You haven&apos;t ordered any custom t-shirts yet. Turn your ideas into wearable art today!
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
                                className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
                            >
                                <div className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:justify-between">
                                    {/* Left: Design Thumbnail & Details */}
                                    <div className="flex items-start gap-4 sm:items-center">
                                        <button
                                            onClick={() => handleOpenMockup(order)}
                                            className="group relative h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-gray-50 text-left transition hover:border-gray-400 focus:outline-none"
                                            title="Click to view T-Shirt Mockup"
                                        >
                                            {order.design?.imageUrl ? (
                                                <>
                                                    <img
                                                        src={order.design.imageUrl}
                                                        alt="Design artwork"
                                                        className="h-full w-full object-cover transition group-hover:scale-105"
                                                    />
                                                    <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 backdrop-blur-[1px] transition group-hover:opacity-100">
                                                        <span className="text-[10px] font-bold text-white">👁️ Preview</span>
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="flex h-full w-full items-center justify-center text-xs text-gray-400">
                                                    No Image
                                                </div>
                                            )}
                                        </button>

                                        <div>
                                            <div className="flex items-center gap-2 text-xs text-gray-400">
                                                <span>Order #{order.id.slice(-8).toUpperCase()}</span>
                                                <span>·</span>
                                                <span>{formatDate(order.createdAt)}</span>
                                            </div>
                                            <p className="mt-1 line-clamp-2 text-sm font-medium text-gray-900">
                                                &quot;{order.design?.prompt || "Custom T-Shirt Design"}&quot;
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

                                    {/* Right: Status, Price & Preview Button */}
                                    <div className="flex flex-row items-center justify-between gap-6 border-t border-gray-100 pt-4 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
                                        <div className="text-right">
                                            <span className="block text-base font-bold text-gray-900">
                                                ₹{order.amount}
                                            </span>
                                        </div>

                                        <div className="flex flex-col items-end gap-1.5">
                                            <StatusBadge status={order.status} />
                                            {order.trackingNumber && (
                                                <span className="mt-0.5 text-xs font-semibold text-gray-900">
                                                    Tracking: <span className="font-mono text-blue-600">{order.trackingNumber}</span>
                                                </span>
                                            )}
                                            <button
                                                onClick={() => handleOpenMockup(order)}
                                                className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 shadow-sm transition hover:bg-gray-50 hover:text-black hover:border-gray-300"
                                            >
                                                <span>👕</span> Preview T-Shirt
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                {/* ── Order Progress Stepper ── */}
                                <OrderProgressTracker
                                    status={order.status}
                                    trackingNumber={order.trackingNumber}
                                />

                                {/* ── Fulfillment error banner ── */}
                                {order.status === "FULFILLMENT_FAILED" && (
                                    <div className="border-t border-red-100 bg-red-50/60 px-6 py-4">
                                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                            <div className="flex-1">
                                                <p className="text-sm font-semibold text-red-700">
                                                    ⚠ Fulfillment Failed
                                                </p>
                                                <p className="mt-0.5 text-xs text-red-600">
                                                    {order.fulfillmentError ||
                                                        "An error occurred while placing the order with our print partner."}
                                                </p>
                                                <p className="mt-1 text-[11px] text-red-500/80">
                                                    Your payment is safe. Once the issue is resolved, you can retry below.
                                                </p>
                                            </div>
                                            <button
                                                onClick={() => handleRetryFulfillment(order.id)}
                                                disabled={retryingOrderId === order.id}
                                                className="flex-shrink-0 rounded-lg border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                                {retryingOrderId === order.id ? (
                                                    <span className="flex items-center gap-1.5">
                                                        <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-red-300 border-t-red-700" />
                                                        Retrying…
                                                    </span>
                                                ) : (
                                                    "Retry Fulfillment"
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Production Mockup Preview Modal ── */}
            <OrderMockupModal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                order={selectedMockupOrder}
            />
        </main>
    );
}

