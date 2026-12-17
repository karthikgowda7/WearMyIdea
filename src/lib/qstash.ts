import { Client } from "@upstash/qstash";

/**
 * Lazy singleton QStash client configured with `QSTASH_TOKEN`.
 */
function getQStashClient(): Client {
    const token = process.env.QSTASH_TOKEN;
    if (!token) {
        throw new Error("QSTASH_TOKEN is not configured");
    }
    return new Client({ token });
}

/**
 * Resolves the publicly reachable base URL that QStash will call back into.
 * - Production / Preview: `APP_URL` or `https://${VERCEL_URL}`
 * - Local dev: set `APP_URL` to your ngrok HTTPS URL (or QStash local dev server)
 */
function getBaseUrl(): string {
    if (process.env.APP_URL) {
        return process.env.APP_URL.replace(/\/+$/, "");
    }
    if (process.env.NEXT_PUBLIC_APP_URL) {
        return process.env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
    }
    if (process.env.VERCEL_URL) {
        return `https://${process.env.VERCEL_URL}`;
    }
    return "http://localhost:3000";
}

/**
 * Enqueues a Printrove fulfillment job `{ orderId }` onto Upstash QStash.
 *
 * Retry & Backoff Schedule (`retries: 5`):
 * QStash retries failed deliveries (non-2xx responses) with exponential backoff:
 *   delay = min(86400s, 10 * 2^retryIndex)
 *   - Attempt 1 (initial): immediate
 *   - Retry 1: ~10s
 *   - Retry 2: ~20s
 *   - Retry 3: ~40s
 *   - Retry 4: ~80s
 *   - Retry 5: ~160s
 * Total retry window is ~5 minutes; if all 5 retries fail, QStash sends the
 * dead-letter payload to `POST /api/jobs/fulfill-failed` (`failureCallback`).
 *
 * `deduplicationId`: prevents duplicate jobs for the same order (defaults to `orderId`).
 */
export async function enqueueFulfillmentJob(
    orderId: string,
    deduplicationId: string = orderId
) {
    const client = getQStashClient();
    const baseUrl = getBaseUrl();

    return client.publishJSON({
        url: `${baseUrl}/api/jobs/fulfill`,
        body: { orderId },
        deduplicationId,
        retries: 5,
        failureCallback: `${baseUrl}/api/jobs/fulfill-failed`,
    });
}

/**
 * Enqueues an async AI design generation job `{ jobId }` onto Upstash QStash.
 * Uses `jobId` as `deduplicationId` with `retries: 3` and DLQ callback
 * `/api/jobs/generate-failed`.
 */
export async function enqueueGenerationJob(
    jobId: string,
    deduplicationId: string = jobId
) {
    const client = getQStashClient();
    const baseUrl = getBaseUrl();

    return client.publishJSON({
        url: `${baseUrl}/api/jobs/generate`,
        body: { jobId },
        deduplicationId,
        retries: 3,
        failureCallback: `${baseUrl}/api/jobs/generate-failed`,
    });
}
