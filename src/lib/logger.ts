import crypto from "crypto";

export type LogLevel = "info" | "warn" | "error";

export function getRequestId(req?: Request): string {
    return req?.headers.get("x-request-id") || crypto.randomUUID();
}

export function log(
    level: LogLevel,
    msg: string,
    fields: Record<string, unknown> = {}
) {
    const entry = {
        ts: new Date().toISOString(),
        level,
        msg,
        requestId: (fields.requestId as string | undefined) ?? undefined,
        ...fields,
    };
    const line = JSON.stringify(entry);
    if (level === "error") {
        console.error(line);
    } else if (level === "warn") {
        console.warn(line);
    } else {
        console.log(line);
    }
}
