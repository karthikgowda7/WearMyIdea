/**
 * Single source of truth for WearMyIdea garment & print pricing (in INR).
 *
 * Base plain t-shirt: ₹349
 * Each printed side (front and/or back): +₹150
 */
export const BASE_SHIRT_PRICE_INR = 349;
export const PRINT_SIDE_PRICE_INR = 150;

export interface PriceInput {
    hasFront: boolean;
    hasBack: boolean;
}

/**
 * Computes the server-authoritative order price in INR.
 * Never trust a client-supplied `amount`.
 */
export function calculatePrice({ hasFront, hasBack }: PriceInput): number {
    const printedSides = (hasFront ? 1 : 0) + (hasBack ? 1 : 0);
    return BASE_SHIRT_PRICE_INR + PRINT_SIDE_PRICE_INR * printedSides;
}
