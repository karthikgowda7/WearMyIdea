"use client";

import { useState, useRef, useEffect } from "react";
import { Rnd } from "react-rnd";

export interface PlacementState {
    enabled: boolean;
    normX: number;      // 0 to 1 relative to print box width
    normY: number;      // 0 to 1 relative to print box height
    normWidth: number;  // 0 to 1 relative to print box width
    normHeight: number; // 0 to 1 relative to print box height
}

interface TShirtPreviewProps {
    color: string;
    side: "front" | "back";
    designImageUrl: string;
    placement: PlacementState;
    onPlacementChange: (newPlacement: PlacementState) => void;
}

/* ── Printable area as % of the shirt image container ──
 *  Strictly calibrated to match Printrove's real physical
 *  15.6 × 19.6 in (4680 × 5880 px, aspect ratio ≈ 0.796:1) bounding box. */
const PRINT_AREA = {
    top: 24.5,  // % from top (below collar down to mid abdomen)
    left: 31.8, // % from left (centered precisely across chest)
    width: 36.4, // % of container width
    height: 45.7, // % of container height (4680 / 5880 ≈ 0.796 aspect ratio)
};

const MOCKUPS: Record<string, string> = {
    White: "/mockups/white-tshirt.png",
    Black: "/mockups/black-tshirt.png",
};

export default function TShirtPreview({
    color,
    side,
    designImageUrl,
    placement,
    onPlacementChange,
}: TShirtPreviewProps) {
    const printAreaRef = useRef<HTMLDivElement>(null);
    const [printAreaSize, setPrintAreaSize] = useState({ w: 0, h: 0 });

    /* Measure the printable area once it renders (and on resize) */
    useEffect(() => {
        function measure() {
            if (!printAreaRef.current) return;
            const rect = printAreaRef.current.getBoundingClientRect();
            setPrintAreaSize({ w: rect.width, h: rect.height });
        }

        measure();
        window.addEventListener("resize", measure);
        return () => window.removeEventListener("resize", measure);
    }, []);

    // Convert normalized [0..1] coordinates to pixel coordinates on the canvas
    const pixelWidth = Math.max(40, Math.round(placement.normWidth * printAreaSize.w));
    const pixelHeight = Math.max(40, Math.round(placement.normHeight * printAreaSize.h));
    const pixelX = Math.round(placement.normX * printAreaSize.w);
    const pixelY = Math.round(placement.normY * printAreaSize.h);

    return (
        <div
            className="relative mx-auto w-full overflow-hidden select-none"
            style={{ maxWidth: 420, aspectRatio: "1 / 1" }}
        >
            {/* View indicator badge */}
            <div className="absolute top-3 left-3 z-20 rounded-full border border-gray-200 bg-white/90 px-3 py-1 text-[11px] font-bold tracking-wide uppercase text-gray-800 shadow-sm backdrop-blur-sm">
                <span>👕 {side === "front" ? "Front View" : "Back View"}</span>
            </div>

            {/* Render both mockups stacked; toggle with opacity and adjust scaling */}
            {Object.entries(MOCKUPS).map(([key, src]) => (
                <img
                    key={key}
                    src={src}
                    alt={`${key} T-Shirt (${side})`}
                    className="absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-200"
                    style={{
                        opacity: color === key ? 1 : 0,
                        transform: key === "Black" ? "scale(1.16) translateY(1.2%)" : "none",
                    }}
                    draggable={false}
                />
            ))}

            {/* Printable area bounding box */}
            <div
                ref={printAreaRef}
                className="absolute"
                style={{
                    top: `${PRINT_AREA.top}%`,
                    left: `${PRINT_AREA.left}%`,
                    width: `${PRINT_AREA.width}%`,
                    height: `${PRINT_AREA.height}%`,
                    aspectRatio: "4680 / 5880",
                    border: "1.5px dashed rgba(120,120,120,0.4)",
                    borderRadius: 6,
                    overflow: "hidden",
                    pointerEvents: "auto",
                }}
            >
                {!placement.enabled ? (
                    /* ── Clean Empty State when this side is disabled ── */
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gray-100/40 p-4 text-center backdrop-blur-[2px] transition hover:bg-gray-100/60">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-lg shadow-sm">
                            ✨
                        </div>
                        <p className="text-xs font-bold text-gray-700">
                            No print on {side === "front" ? "Front" : "Back"}
                        </p>
                        <button
                            onClick={() => onPlacementChange({ ...placement, enabled: true })}
                            className="mt-0.5 rounded-lg bg-black px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-gray-800"
                        >
                            + Add to {side === "front" ? "Front" : "Back"} {side === "back" ? "(+₹150)" : ""}
                        </button>
                    </div>
                ) : printAreaSize.w > 0 ? (
                    /* ── Draggable & Free Resizable Design Overlay ── */
                    <Rnd
                        bounds="parent"
                        lockAspectRatio={false}
                        size={{ width: pixelWidth, height: pixelHeight }}
                        position={{ x: pixelX, y: pixelY }}
                        minWidth={40}
                        minHeight={40}
                        onDragStop={(_e, d) => {
                            if (printAreaSize.w <= 0 || printAreaSize.h <= 0) return;
                            const nextX = Math.max(0, Math.min(printAreaSize.w - pixelWidth, d.x));
                            const nextY = Math.max(0, Math.min(printAreaSize.h - pixelHeight, d.y));
                            onPlacementChange({
                                ...placement,
                                normX: nextX / printAreaSize.w,
                                normY: nextY / printAreaSize.h,
                            });
                        }}
                        onResizeStop={(_e, _dir, ref, _delta, position) => {
                            if (printAreaSize.w <= 0 || printAreaSize.h <= 0) return;
                            const newW = ref.offsetWidth;
                            const newH = ref.offsetHeight;
                            onPlacementChange({
                                ...placement,
                                normWidth: Math.max(0.1, Math.min(1, newW / printAreaSize.w)),
                                normHeight: Math.max(0.1, Math.min(1, newH / printAreaSize.h)),
                                normX: Math.max(0, Math.min(1, position.x / printAreaSize.w)),
                                normY: Math.max(0, Math.min(1, position.y / printAreaSize.h)),
                            });
                        }}
                        style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "move",
                        }}
                        enableResizing={{
                            topLeft: true,
                            topRight: true,
                            bottomLeft: true,
                            bottomRight: true,
                            top: false,
                            right: false,
                            bottom: false,
                            left: false,
                        }}
                        resizeHandleStyles={{
                            topLeft: handleStyle,
                            topRight: handleStyle,
                            bottomLeft: handleStyle,
                            bottomRight: handleStyle,
                        }}
                    >
                        <div className="group relative h-full w-full">
                            <img
                                src={designImageUrl}
                                alt="Your design"
                                className="pointer-events-none h-full w-full object-contain"
                                draggable={false}
                            />
                            {/* Hover button to remove print from this side */}
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onPlacementChange({ ...placement, enabled: false });
                                }}
                                title={`Remove design from ${side}`}
                                className="absolute -top-2.5 -right-2.5 z-30 hidden h-6 w-6 items-center justify-center rounded-full bg-red-600 text-white text-xs font-bold shadow-md transition group-hover:flex hover:bg-red-700"
                            >
                                ✕
                            </button>
                        </div>
                    </Rnd>
                ) : null}
            </div>
        </div>
    );
}

/* Small visible resize handles at corners */
const handleStyle: React.CSSProperties = {
    width: 10,
    height: 10,
    background: "#fff",
    border: "1.5px solid #111",
    borderRadius: 2,
};

