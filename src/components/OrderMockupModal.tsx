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
        frontDesign?: { prompt: string; imageUrl?: string } | null;
        backDesign?: { prompt: string; imageUrl?: string } | null;
        frontDimensions?: any;
        backDimensions?: any;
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
    const [activeSide, setActiveSide] = useState<"front" | "back">("front");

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

    // Determine active side print dimensions and image
    const isFront = activeSide === "front";
    const sideDims = isFront
        ? (order.frontDimensions || (!order.backDimensions ? { width: 4680, height: 5880, top: 0, left: 0 } : null))
        : (order.backDimensions || null);
    
    const sideImage = isFront
        ? (order.frontDesign?.imageUrl || order.design.imageUrl)
        : (order.backDesign?.imageUrl || (order.backDimensions ? order.design.imageUrl : null));

    // Calculate percentage positioning inside the chest print bounding area
    const widthPercent = sideDims ? Math.min(100, Math.max(10, Math.round((sideDims.width / 4680) * 100))) : 100;
    const heightPercent = sideDims ? Math.min(100, Math.max(10, Math.round((sideDims.height / 5880) * 100))) : 100;
    const leftPercent = sideDims ? Math.min(90, Math.max(0, Math.round((sideDims.left / 4680) * 100))) : 0;
    const topPercent = sideDims ? Math.min(90, Math.max(0, Math.round((sideDims.top / 5880) * 100))) : 0;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 animate-fadeIn">
            {/* Backdrop */}
            <div
                className="fixed inset-0 bg-black/75 backdrop-blur-md transition-opacity"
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
                                Order #{order.id.slice(-8).toUpperCase()} · ₹{order.amount}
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
                    <div className="relative flex flex-col items-center justify-center border-b border-gray-100 bg-gradient-to-b from-gray-50 via-gray-100/50 to-gray-100 p-6 md:border-b-0 md:border-r">
                        {/* Side Switcher Tabs */}
                        <div className="mb-4 flex w-full max-w-[280px] rounded-full border border-gray-200 bg-white p-1 shadow-2xs">
                            <button
                                onClick={() => setActiveSide("front")}
                                className={`flex-1 rounded-full py-1.5 text-xs font-bold transition ${
                                    activeSide === "front" ? "bg-black text-white shadow-xs" : "text-gray-600 hover:text-black"
                                }`}
                            >
                                Front View
                            </button>
                            <button
                                onClick={() => setActiveSide("back")}
                                className={`flex-1 rounded-full py-1.5 text-xs font-bold transition ${
                                    activeSide === "back" ? "bg-black text-white shadow-xs" : "text-gray-600 hover:text-black"
                                }`}
                            >
                                Back View
                            </button>
                        </div>

                        {/* Mockup Display Box */}
                        <div className="relative aspect-square w-full max-w-[340px] overflow-hidden rounded-2xl border border-gray-200/60 bg-white shadow-md select-none">
                            <img
                                src={mockupSrc}
                                alt={`${selectedColor} T-Shirt Mockup (${activeSide})`}
                                className="h-full w-full select-none object-contain transition-transform duration-300"
                                style={{
                                    transform:
                                        selectedColor === "Black"
                                            ? "scale(1.12) translateY(1.5%)"
                                            : "none",
                                }}
                            />

                            {/* Chest Print Area & Scaled Artwork */}
                            <div
                                className="absolute"
                                style={{
                                    top: "24.5%",
                                    left: "31.8%",
                                    width: "36.4%",
                                    height: "45.7%",
                                    aspectRatio: "4680 / 5880",
                                }}
                            >
                                {sideDims && sideImage ? (
                                    <div
                                        className="absolute flex items-center justify-center transition-all duration-300"
                                        style={{
                                            left: `${leftPercent}%`,
                                            top: `${topPercent}%`,
                                            width: `${widthPercent}%`,
                                            height: `${heightPercent}%`,
                                        }}
                                    >
                                        <img
                                            src={sideImage}
                                            alt="Custom AI Artwork"
                                            className={`h-full w-full object-contain ${
                                                isWhite ? "mix-blend-multiply" : ""
                                            }`}
                                        />
                                    </div>
                                ) : (
                                    <div className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-gray-300 bg-black/5 text-center backdrop-blur-[1px]">
                                        <span className="text-[11px] font-bold text-gray-500">
                                            🚫 Plain (No Print on {activeSide.toUpperCase()})
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Static Ordered Color Badge */}
                        <div className="mt-4 flex items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-1.5 shadow-xs">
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
                                <p className="mt-1 text-sm font-semibold leading-relaxed text-gray-900">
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
                            <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-4 text-xs text-blue-950">
                                <div className="flex items-center gap-2 font-bold text-blue-900">
                                    <span>🖨️ Production &amp; Print Specs (4680 × 5880 px)</span>
                                </div>
                                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-blue-900">
                                    <div className="rounded border border-blue-200/60 bg-white/70 p-2">
                                        <span className="font-semibold text-gray-600 block mb-0.5">Front Print:</span>
                                        <strong>
                                            {order.frontDimensions
                                                ? `${order.frontDimensions.width}×${order.frontDimensions.height} px`
                                                : (!order.backDimensions ? "4680×5880 px (Full)" : "None (Plain)")}
                                        </strong>
                                    </div>
                                    <div className="rounded border border-blue-200/60 bg-white/70 p-2">
                                        <span className="font-semibold text-gray-600 block mb-0.5">Back Print:</span>
                                        <strong>
                                            {order.backDimensions
                                                ? `${order.backDimensions.width}×${order.backDimensions.height} px`
                                                : "None (Plain)"}
                                        </strong>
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
                                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs font-bold text-white transition hover:bg-gray-800 shadow-sm"
                                >
                                    <span>📥</span> Download AI Image
                                </a>
                            )}
                            <button
                                onClick={onClose}
                                className="rounded-xl border border-gray-200 px-5 py-2.5 text-xs font-bold text-gray-700 transition hover:bg-gray-100"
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
