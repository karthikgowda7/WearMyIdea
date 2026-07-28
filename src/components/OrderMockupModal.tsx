"use client";

import { useState, useEffect } from "react";

interface OrderMockupModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: {
        id: string;
        color?: string;
        size?: string;
        amount: number;
        status: string;
        createdAt: string;
        trackingNumber?: string;
        design: {
            prompt: string;
            imageUrl?: string;
        };
    } | null;
}

const MOCKUPS: Record<string, string> = {
    White: "/mockups/white-tshirt.png",
    Black: "/mockups/black-tshirt.png",
};

export default function OrderMockupModal({
    isOpen,
    onClose,
    order,
}: OrderMockupModalProps) {
    const [selectedColor, setSelectedColor] = useState<string>("Black");

    useEffect(() => {
        if (order?.color) {
            setSelectedColor(order.color);
        }
    }, [order]);

    // Close modal on Escape key
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        if (isOpen) {
            window.addEventListener("keydown", handleKeyDown);
        }
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen || !order) return null;

    const mockupSrc = MOCKUPS[selectedColor] || MOCKUPS.Black;
    const isWhite = selectedColor === "White";

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 animate-fadeIn">
            {/* Backdrop */}
            <div
                className="fixed inset-0 bg-black/70 backdrop-blur-md transition-opacity"
                onClick={onClose}
            />

            {/* Modal Dialog Container */}
            <div className="relative z-10 w-full max-w-4xl overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl transition-all">
                {/* Modal Header */}
                <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-black text-white text-base shadow-sm">
                            👕
                        </div>
                        <div>
                            <h3 className="text-base font-bold text-gray-900">
                                Production T-Shirt Mockup Preview
                            </h3>
                            <p className="text-xs text-gray-500 font-mono">
                                Order #{order.id.slice(-8).toUpperCase()}
                            </p>
                        </div>
                    </div>

                    <button
                        onClick={onClose}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition"
                    >
                        ✕
                    </button>
                </div>

                {/* Modal Body */}
                <div className="grid grid-cols-1 md:grid-cols-2">
                    {/* Left Column: Interactive T-Shirt Mockup Canvas */}
                    <div className="relative flex flex-col items-center justify-center border-b border-gray-100 bg-gradient-to-b from-gray-50 via-gray-100/50 to-gray-100 p-8 md:border-b-0 md:border-r">
                        {/* Mockup Display Box */}
                        <div className="relative aspect-square w-full max-w-[340px] overflow-hidden rounded-2xl border border-gray-200/60 bg-white shadow-md">
                            <img
                                src={mockupSrc}
                                alt={`${selectedColor} T-Shirt Mockup`}
                                className="h-full w-full select-none object-contain transition-transform duration-300"
                                style={{
                                    transform:
                                        selectedColor === "Black"
                                            ? "scale(1.12) translateY(1.5%)"
                                            : "none",
                                }}
                            />

                            {/* Chest Print Overlay */}
                            <div
                                className="absolute flex items-center justify-center"
                                style={{
                                    top: "26%",
                                    left: "28%",
                                    width: "44%",
                                    height: "42%",
                                }}
                            >
                                {order.design.imageUrl ? (
                                    <img
                                        src={order.design.imageUrl}
                                        alt="Custom AI Artwork"
                                        className={`max-h-full max-w-full object-contain ${
                                            isWhite ? "mix-blend-multiply" : ""
                                        }`}
                                    />
                                ) : (
                                    <span className="text-xs text-gray-400">
                                        No Artwork
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Static Ordered Color Badge */}
                        <div className="mt-5 flex items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-1.5 shadow-sm">
                            <span className="text-xs font-medium text-gray-500">
                                Ordered Color:
                            </span>
                            <span className="flex items-center gap-1.5 text-xs font-bold text-gray-900">
                                <span
                                    className="h-2.5 w-2.5 rounded-full border border-gray-300"
                                    style={{
                                        backgroundColor:
                                            selectedColor.toLowerCase(),
                                    }}
                                />
                                {selectedColor}
                            </span>
                        </div>
                    </div>

                    {/* Right Column: Order & Production Specs */}
                    <div className="flex flex-col justify-between p-6 md:p-8">
                        <div className="space-y-5">
                            {/* AI Prompt */}
                            <div>
                                <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                                    AI Artwork Concept
                                </span>
                                <p className="mt-1.5 text-sm font-semibold leading-relaxed text-gray-900">
                                    &quot;{order.design.prompt}&quot;
                                </p>
                            </div>

                            {/* Garment Details Grid */}
                            <div className="grid grid-cols-2 gap-3 rounded-xl border border-gray-200/80 bg-gray-50/80 p-4 text-xs">
                                <div>
                                    <span className="text-gray-500">Garment Style</span>
                                    <p className="font-semibold text-gray-900">
                                        Half-Sleeve Round Neck
                                    </p>
                                </div>
                                <div>
                                    <span className="text-gray-500">Ordered Size</span>
                                    <p className="font-semibold text-gray-900">
                                        {order.size || "M"}
                                    </p>
                                </div>
                                <div>
                                    <span className="text-gray-500">Fabric Quality</span>
                                    <p className="font-semibold text-gray-900">
                                        100% Combed Cotton (180 GSM)
                                    </p>
                                </div>
                                <div>
                                    <span className="text-gray-500">Print Method</span>
                                    <p className="font-semibold text-gray-900">
                                        DTG (Direct-to-Garment)
                                    </p>
                                </div>
                            </div>

                            {/* Print Specs Banner */}
                            <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4 text-xs text-blue-900">
                                <div className="flex items-center gap-2 font-bold text-blue-900">
                                    <span>🖨️ Production & Print Specs</span>
                                </div>
                                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-blue-800">
                                    <div>
                                        Resolution: <strong>4680 × 5880 px</strong>
                                    </div>
                                    <div>
                                        Print Dimensions: <strong>15.6 × 19.6 in</strong>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Footer Actions */}
                        <div className="mt-6 flex items-center gap-3 border-t border-gray-100 pt-5">
                            {order.design.imageUrl && (
                                <a
                                    href={order.design.imageUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    download
                                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-gray-800 shadow-sm"
                                >
                                    <span>📥</span> Download AI Image
                                </a>
                            )}
                            <button
                                onClick={onClose}
                                className="rounded-xl border border-gray-200 px-5 py-2.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-100"
                            >
                                Close Preview
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
