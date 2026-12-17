import { describe, it, expect, vi } from "vitest";
import { OrderStatus } from "@prisma/client";
import { prismaMock } from "./mocks/prisma";

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { ALLOWED_TRANSITIONS, transition } from "@/lib/orderState";

describe("orderState", () => {
    it("allows every transition defined in ALLOWED_TRANSITIONS", async () => {
        prismaMock.order.updateMany.mockResolvedValue({ count: 1 });

        for (const [from, targets] of Object.entries(ALLOWED_TRANSITIONS)) {
            for (const to of targets) {
                const ok = await transition("ord_1", from as OrderStatus, to);
                expect(ok).toBe(true);
            }
        }
    });

    it("rejects illegal transitions", async () => {
        await expect(
            transition("ord_1", OrderStatus.CREATED, OrderStatus.SHIPPED)
        ).rejects.toThrow("Invalid order status transition");

        await expect(
            transition("ord_1", OrderStatus.DELIVERED, OrderStatus.PAID)
        ).rejects.toThrow("Invalid order status transition");
    });

    it("returns false when updateMany count is 0 (lost race)", async () => {
        prismaMock.order.updateMany.mockResolvedValue({ count: 0 });
        const ok = await transition("ord_1", OrderStatus.CREATED, OrderStatus.PAID);
        expect(ok).toBe(false);
    });
});
