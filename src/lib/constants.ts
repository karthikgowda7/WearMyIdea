/**
 * Shared constants for the print area and mockup visuals.
 * 
 * The print area is calibrated to 15.6 × 19.6 inches (4680 × 5880 px at 300 DPI)
 * on a standard half-sleeve round neck t-shirt.
 */
export const PRINT_AREA_CONFIG = {
    // Positioning relative to the mockup container (based on identical mockup images)
    top: 23.5,  // % from top edge
    left: 30.5, // % from left edge
    width: 39,  // % of container width
    
    // We only need top, left, and width. 
    // Height is strictly derived from the physical 15.6 x 19.6 aspect ratio.
    aspectRatio: "4680 / 5880",
};

export const MOCKUPS: Record<string, string> = {
    White: "/mockups/white-tshirt.png",
    Black: "/mockups/black-tshirt.png",
};
