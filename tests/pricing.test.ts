import { describe, it, expect } from "vitest";
import { calculatePrice } from "@/lib/pricing";

describe("calculatePrice", () => {
    it("returns 349 for a plain t-shirt", () => {
        expect(calculatePrice({ hasFront: false, hasBack: false })).toBe(349);
    });

    it("returns 499 for a single-sided print (front or back)", () => {
        expect(calculatePrice({ hasFront: true, hasBack: false })).toBe(499);
        expect(calculatePrice({ hasFront: false, hasBack: true })).toBe(499);
    });

    it("returns 649 for both front and back prints", () => {
        expect(calculatePrice({ hasFront: true, hasBack: true })).toBe(649);
    });
});
