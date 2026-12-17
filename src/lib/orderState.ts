import { OrderStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Explicit order lifecycle state machine.
 *
 * CREATED ──▶ PAID ──▶ PROCESSING ──▶ SHIPPED ──▶ DELIVERED
 *               ▲ │        │  ▲
 *               │ ▼        ▼  │ (transient failure resets to PAID for QStash retry)
 *               └─┴── FULFILLMENT_FAILED
 *                       │
 *                       └──(manual retry)──▶ PAID ──(enqueued to QStash)──▶ PROCESSING
 */
export const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
    [OrderStatus.CREATED]: [OrderStatus.PAID],
    [OrderStatus.PAID]: [OrderStatus.PROCESSING, OrderStatus.FULFILLMENT_FAILED],
    [OrderStatus.PROCESSING]: [
        OrderStatus.PAID,
        OrderStatus.SHIPPED,
        OrderStatus.DELIVERED,
        OrderStatus.FULFILLMENT_FAILED,
    ],
    [OrderStatus.FULFILLMENT_FAILED]: [OrderStatus.PAID, OrderStatus.PROCESSING],
    [OrderStatus.SHIPPED]: [OrderStatus.DELIVERED],
    [OrderStatus.DELIVERED]: [],
};

/**
 * Atomically transitions an order from `from` to `to` using a conditional
 * `updateMany` (`WHERE id = orderId AND status = from`).
 *
 * Returns `true` only if this caller won the transition (`count === 1`),
 * preventing concurrent double-fulfillment or duplicate retry races.
 */
export async function transition(
    orderId: string,
    from: OrderStatus,
    to: OrderStatus,
    extraData?: Omit<Prisma.OrderUpdateManyMutationInput, "status">
): Promise<boolean> {
    const allowed = ALLOWED_TRANSITIONS[from];
    if (!allowed.includes(to)) {
        throw new Error(`Invalid order status transition: ${from} -> ${to}`);
    }

    const result = await prisma.order.updateMany({
        where: {
            id: orderId,
            status: from,
        },
        data: {
            ...extraData,
            status: to,
        },
    });

    return result.count === 1;
}
