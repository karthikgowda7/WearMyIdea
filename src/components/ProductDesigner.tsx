"use client";

import { useState, useEffect } from "react";
import TShirtPreview, { PlacementState } from "./TShirtPreview";
import { toPrintroveDimensions, PrintDimensions } from "@/lib/printrove-variants";
import { calculatePrice } from "@/lib/pricing";

export interface DesignPlacementConfig {
    amount: number;
    frontPlacement: { enabled: boolean; dimensions: PrintDimensions } | null;
    backPlacement: { enabled: boolean; dimensions: PrintDimensions } | null;
}

interface ProductDesignerProps {
    designImageUrl: string;
    selectedColor: string;
    selectedSize: string;
    onColorChange: (color: string) => void;
    onSizeChange: (size: string) => void;
    onContinue: (config: DesignPlacementConfig) => void;
    onCancel: () => void;
}

const COLORS = ["White", "Black"] as const;
const SIZES = ["S", "M", "L", "XL"] as const;

interface StockEntry {
    variantId: number;
    color: string;
    size: string;
    stockStatus: "in_stock" | "out_of_stock";
}

const COLOR_HEX: Record<string, string> = {
    White: "#ffffff",
    Black: "#1a1a1a",
};

export default function ProductDesigner({
    designImageUrl,
    selectedColor,
    selectedSize,
    onColorChange,
    onSizeChange,
    onContinue,
    onCancel,
}: ProductDesignerProps) {
    const [activeTab, setActiveTab] = useState<"front" | "back">("front");

    /* ── Placement State for Front and Back ── */
    const [frontPlacement, setFrontPlacement] = useState<PlacementState>({
        enabled: true,
        normX: 0.2,
        normY: 0.15,
        normWidth: 0.6,
        normHeight: 0.55,
    });

    const [backPlacement, setBackPlacement] = useState<PlacementState>({
        enabled: false,
        normX: 0.2,
        normY: 0.15,
        normWidth: 0.6,
        normHeight: 0.55,
    });

    const activePlacement = activeTab === "front" ? frontPlacement : backPlacement;
    const setActivePlacement = activeTab === "front" ? setFrontPlacement : setBackPlacement;

    /* ── DPI & Quality calculations ── */
    // Print area: 15.60 × 19.60 inches. Native AI art res: 1024 × 1024 px.
    const widthInches = activePlacement.normWidth * 15.6;
    const heightInches = activePlacement.normHeight * 19.6;
    const maxDimInches = Math.max(widthInches, heightInches, 1);
    const effectiveDpi = Math.round(1024 / maxDimInches);
    const isLowResolution = effectiveDpi < 150;

    /* ── Price computation (single source of truth) ── */
    const numSides = (frontPlacement.enabled ? 1 : 0) + (backPlacement.enabled ? 1 : 0);
    const totalPrice = calculatePrice({
        hasFront: frontPlacement.enabled,
        hasBack: backPlacement.enabled,
    });

    function applyPreset(preset: "full" | "center" | "left_chest" | "plain") {
        if (preset === "plain") {
            setFrontPlacement((p) => ({ ...p, enabled: false }));
            setBackPlacement((p) => ({ ...p, enabled: false }));
        } else if (preset === "full") {
            setActivePlacement((p) => ({ ...p, normX: 0, normY: 0, normWidth: 1, normHeight: 1, enabled: true }));
        } else if (preset === "center") {
            setActivePlacement((p) => ({ ...p, normX: 0.2, normY: 0.15, normWidth: 0.6, normHeight: 0.55, enabled: true }));
        } else if (preset === "left_chest") {
            // Left chest emblem (viewer's right, top shoulder area)
            setActivePlacement((p) => ({ ...p, normX: 0.64, normY: 0.12, normWidth: 0.32, normHeight: 0.32, enabled: true }));
        }
    }

    function handleContinueClick() {
        const frontDims = frontPlacement.enabled
            ? toPrintroveDimensions(frontPlacement.normWidth, frontPlacement.normHeight, frontPlacement.normX, frontPlacement.normY)
            : null;
        const backDims = backPlacement.enabled
            ? toPrintroveDimensions(backPlacement.normWidth, backPlacement.normHeight, backPlacement.normX, backPlacement.normY)
            : null;

        onContinue({
            amount: totalPrice,
            frontPlacement: frontPlacement.enabled ? { enabled: true, dimensions: frontDims! } : null,
            backPlacement: backPlacement.enabled ? { enabled: true, dimensions: backDims! } : null,
        });
    }

    /* ── Stock state ── */
    const [stockData, setStockData] = useState<StockEntry[]>([]);
    const [stockLoading, setStockLoading] = useState(true);
    const [stockError, setStockError] = useState(false);

    /* Fetch stock once when the modal mounts. */
    useEffect(() => {
        let cancelled = false;

        fetch("/api/printrove-stock")
            .then((res) => {
                if (!res.ok) throw new Error("fetch failed");
                return res.json() as Promise<StockEntry[]>;
            })
            .then((data) => {
                if (cancelled) return;
                setStockData(data);

                const firstAvailable = SIZES.find(
                    (s) =>
                        data.find(
                            (e) =>
                                e.color === selectedColor &&
                                e.size === s &&
                                e.stockStatus === "in_stock"
                        )
                );
                if (
                    firstAvailable &&
                    !data.find(
                        (e) =>
                            e.color === selectedColor &&
                            e.size === selectedSize &&
                            e.stockStatus === "in_stock"
                    )
                ) {
                    onSizeChange(firstAvailable);
                }
            })
            .catch(() => {
                if (!cancelled) setStockError(true);
            })
            .finally(() => {
                if (!cancelled) setStockLoading(false);
            });

        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function isSizeAvailable(size: string): boolean {
        if (stockLoading || stockError || stockData.length === 0) return true;
        const entry = stockData.find(
            (e) => e.color === selectedColor && e.size === size
        );
        return !entry || entry.stockStatus === "in_stock";
    }

    const selectedVariantAvailable =
        stockLoading ||
        stockError ||
        stockData.length === 0 ||
        !!stockData.find(
            (e) =>
                e.color === selectedColor &&
                e.size === selectedSize &&
                e.stockStatus === "in_stock"
        );

    const canSubmit = selectedVariantAvailable;

    function handleColorChange(color: string) {
        onColorChange(color);
        if (stockData.length === 0) return;
        const currentOk = stockData.find(
            (e) =>
                e.color === color &&
                e.size === selectedSize &&
                e.stockStatus === "in_stock"
        );
        if (!currentOk) {
            const first = SIZES.find((s) =>
                stockData.find(
                    (e) =>
                        e.color === color &&
                        e.size === s &&
                        e.stockStatus === "in_stock"
                )
            );
            if (first) onSizeChange(first);
        }
    }

    return (
        /* ── Full-screen overlay ── */
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-fadeIn">
            <div
                className="relative flex w-full flex-col md:flex-row overflow-hidden rounded-2xl bg-white text-gray-900 shadow-2xl"
                style={{ maxWidth: 980, maxHeight: "92vh" }}
            >
                {/* ────────── Close button ────────── */}
                <button
                    onClick={onCancel}
                    className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/80 backdrop-blur text-gray-500 shadow-sm transition hover:bg-gray-100 hover:text-gray-900 md:bg-transparent md:shadow-none"
                    aria-label="Close"
                >
                    ✕
                </button>

                {/* ────────── Left panel ────────── */}
                <div className="flex w-full md:w-[40%] min-w-[320px] flex-col justify-between overflow-y-auto border-b md:border-b-0 md:border-r border-gray-200 p-6">
                    <div>
                        <div className="flex items-start justify-between">
                            <div>
                                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                                    Men&apos;s Clothing
                                </p>
                                <h2 className="mt-1 text-lg font-bold leading-tight text-gray-900">
                                    Half Sleeve Round Neck T-Shirt
                                </h2>
                                <p className="mt-0.5 text-xs text-gray-400">
                                    Print Area: 15.60 in × 19.60 in (4680×5880 px)
                                </p>
                            </div>
                            <div className="text-right flex-shrink-0 ml-2">
                                <p className="text-xl font-black text-gray-900">₹{totalPrice}</p>
                                <p className="text-[10px] font-semibold text-gray-500">
                                    {numSides === 2 ? "Front + Back Print" : numSides === 1 ? "Single Side Print" : "Plain Garment (No Print)"}
                                </p>
                            </div>
                        </div>

                        {/* ── Color picker ── */}
                        <div className="mt-6">
                            <div className="mb-2 flex items-center justify-between">
                                <p className="text-sm font-semibold">Color</p>
                                <span className="text-xs font-medium text-gray-600">{selectedColor}</span>
                            </div>
                            <div className="flex gap-3">
                                {COLORS.map((c) => (
                                    <button
                                        key={c}
                                        onClick={() => handleColorChange(c)}
                                        title={c}
                                        className={`h-8 w-8 rounded-full border-2 transition ${
                                            selectedColor === c
                                                ? "border-black ring-2 ring-black/20 scale-105"
                                                : "border-gray-300 hover:border-gray-500"
                                        }`}
                                        style={{ backgroundColor: COLOR_HEX[c] }}
                                    />
                                ))}
                            </div>
                        </div>

                        {/* ── Design thumbnail & Side summary ── */}
                        <div className="mt-6">
                            <div className="mb-2 flex items-center justify-between">
                                <p className="text-sm font-semibold">Your Design</p>
                                <span className="text-xs font-semibold text-gray-400">
                                    Free Resize &amp; Drag
                                </span>
                            </div>
                            <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50/50 p-3">
                                <img
                                    src={designImageUrl}
                                    alt="Design preview"
                                    className="h-16 w-16 rounded-lg border border-gray-200 object-cover bg-white shadow-sm"
                                />
                                <div className="flex-1 text-xs">
                                    <p className="font-bold text-gray-900">AI Artwork</p>
                                    <div className="mt-1 flex flex-col gap-1 text-gray-600">
                                        <div className="flex items-center justify-between">
                                            <span>Front Print:</span>
                                            <span className={`font-semibold ${frontPlacement.enabled ? "text-emerald-700" : "text-gray-400"}`}>
                                                {frontPlacement.enabled ? "Enabled" : "Disabled"}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between">
                                            <span>Back Print:</span>
                                            <span className={`font-semibold ${backPlacement.enabled ? "text-blue-700" : "text-gray-400"}`}>
                                                {backPlacement.enabled ? "Enabled (+₹150)" : "Disabled"}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── Size selector ── */}
                        <div className="mt-6">
                            <div className="mb-2 flex items-center gap-2">
                                <p className="text-sm font-semibold">Size</p>
                                {stockLoading && (
                                    <span className="text-xs text-gray-400">
                                        Checking availability…
                                    </span>
                                )}
                                {stockError && (
                                    <span className="text-xs text-amber-500">
                                        ⚠ Stock check error
                                    </span>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {SIZES.map((s) => {
                                    const available = isSizeAvailable(s);
                                    return (
                                        <div key={s} className="flex flex-col items-center gap-0.5">
                                            <button
                                                onClick={() => {
                                                    if (available) onSizeChange(s);
                                                }}
                                                disabled={!available}
                                                title={!available ? "Out of Stock" : s}
                                                className={`rounded-lg border px-4 py-2 text-sm font-semibold transition ${
                                                    !available
                                                        ? "cursor-not-allowed border-gray-200 bg-gray-50 text-gray-300 opacity-50"
                                                        : selectedSize === s
                                                          ? "bg-black text-white shadow-sm"
                                                          : "border-gray-300 bg-white text-gray-700 hover:border-gray-500 hover:bg-gray-50"
                                                }`}
                                            >
                                                {s}
                                            </button>
                                            {!available && (
                                                <span className="text-[10px] font-medium text-red-500">
                                                    Sold Out
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* ── Price Breakdown Box ── */}
                        <div className="mt-6 rounded-xl border border-gray-200/80 bg-gray-50 p-3.5 text-xs">
                            <div className="flex justify-between py-1 text-gray-600">
                                <span>Base Garment (Plain T-Shirt)</span>
                                <span className="font-semibold text-gray-900">₹349</span>
                            </div>
                            {frontPlacement.enabled && (
                                <div className="flex justify-between py-1 text-emerald-700 font-semibold">
                                    <span>Front Side Custom Print</span>
                                    <span>+₹150</span>
                                </div>
                            )}
                            {backPlacement.enabled && (
                                <div className="flex justify-between py-1 text-blue-700 font-semibold">
                                    <span>Back Side Custom Print</span>
                                    <span>+₹150</span>
                                </div>
                            )}
                            <div className="mt-2 flex justify-between border-t border-gray-200 pt-2 text-sm font-bold text-gray-900">
                                <span>Total Price</span>
                                <span>₹{totalPrice}</span>
                            </div>
                        </div>
                    </div>

                    {/* ── Bottom actions ── */}
                    <div className="mt-6 flex gap-3 pt-2">
                        <button
                            onClick={onCancel}
                            className="flex-1 rounded-xl border border-gray-300 py-3 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
                        >
                            Cancel
                        </button>
                        <button
                            onClick={handleContinueClick}
                            disabled={!canSubmit}
                            className={`flex-[1.4] rounded-xl py-3 text-sm font-bold text-white shadow-md transition ${
                                canSubmit
                                    ? "bg-black hover:bg-gray-800"
                                    : "cursor-not-allowed bg-gray-300 text-gray-500"
                            }`}
                        >
                            {!selectedVariantAvailable
                                ? "Out of Stock"
                                : numSides === 0
                                  ? "Buy Plain T-Shirt · ₹349"
                                  : `Continue · ₹${totalPrice}`}
                        </button>
                    </div>
                </div>

                {/* ────────── Right panel ────────── */}
                <div className="flex w-full md:w-[60%] flex-col bg-gray-50/70 min-h-[440px] md:min-h-0">
                    {/* Front / Back tabs */}
                    <div className="flex border-b border-gray-200 bg-white">
                        <button
                            onClick={() => setActiveTab("front")}
                            className={`flex-1 flex items-center justify-center gap-2 py-3.5 text-center text-sm font-bold transition border-b-2 ${
                                activeTab === "front"
                                    ? "border-black text-black bg-gray-50/40"
                                    : "border-transparent text-gray-400 hover:text-gray-700"
                            }`}
                        >
                            <span>👕 FRONT</span>
                            <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    frontPlacement.enabled ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-500"
                                }`}
                            >
                                {frontPlacement.enabled ? "ON" : "OFF"}
                            </span>
                        </button>
                        <button
                            onClick={() => setActiveTab("back")}
                            className={`flex-1 flex items-center justify-center gap-2 py-3.5 text-center text-sm font-bold transition border-b-2 ${
                                activeTab === "back"
                                    ? "border-black text-black bg-gray-50/40"
                                    : "border-transparent text-gray-400 hover:text-gray-700"
                            }`}
                        >
                            <span>👕 BACK</span>
                            <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    backPlacement.enabled ? "bg-blue-100 text-blue-800" : "bg-gray-100 text-gray-500"
                                }`}
                            >
                                {backPlacement.enabled ? "ON (+₹150)" : "OFF"}
                            </span>
                        </button>
                    </div>

                    {/* Placement Presets and DPI toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200/80 bg-white px-5 py-2 text-xs">
                        <div className="flex items-center gap-1.5 text-gray-600">
                            <span className="font-bold text-gray-700">📍 Presets:</span>
                            <button
                                onClick={() => applyPreset("plain")}
                                className="rounded border border-gray-200 px-2 py-1 text-[11px] font-medium transition hover:border-gray-400 hover:bg-gray-50 hover:text-black"
                            >
                                Plain (No Print)
                            </button>
                            <button
                                onClick={() => applyPreset("full")}
                                className="rounded border border-gray-200 px-2 py-1 text-[11px] font-medium transition hover:border-gray-400 hover:bg-gray-50 hover:text-black"
                            >
                                Full Area
                            </button>
                            <button
                                onClick={() => applyPreset("center")}
                                className="rounded border border-gray-200 px-2 py-1 text-[11px] font-medium transition hover:border-gray-400 hover:bg-gray-50 hover:text-black"
                            >
                                Center Chest
                            </button>
                            <button
                                onClick={() => applyPreset("left_chest")}
                                className="rounded border border-gray-200 px-2 py-1 text-[11px] font-medium transition hover:border-gray-400 hover:bg-gray-50 hover:text-black"
                            >
                                Left Chest
                            </button>
                        </div>

                        {activePlacement.enabled && (
                            <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-2xs ${
                                    isLowResolution
                                        ? "bg-amber-100 text-amber-900 border border-amber-300"
                                        : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                }`}
                                title="Effective print resolution computed against 15.6 × 19.6 in Printrove boundary."
                            >
                                {isLowResolution ? "⚠" : "✨"} {effectiveDpi} DPI {isLowResolution && "· Low Res / Blurry"}
                            </span>
                        )}
                    </div>

                    {/* Preview area */}
                    <div className="flex flex-1 items-center justify-center overflow-hidden p-4 sm:p-6">
                        <TShirtPreview
                            color={selectedColor}
                            side={activeTab}
                            designImageUrl={designImageUrl}
                            placement={activePlacement}
                            onPlacementChange={setActivePlacement}
                        />
                    </div>

                    {/* Helpful instructions footer */}
                    <div className="border-t border-gray-200/70 bg-gray-100/50 px-5 py-2 text-center text-[11px] text-gray-500">
                        Drag corners to resize freely in any aspect ratio. Hover design and click <span className="font-bold text-red-600">✕</span> to remove print from this side.
                    </div>
                </div>
            </div>
        </div>
    );
}
