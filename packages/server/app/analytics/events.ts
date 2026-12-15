import type { AnalyticsEngineDataset } from "@cloudflare/workers-types";
import { UAParser } from "ua-parser-js";

// Custom events (e.g. clicks) are written to their own Analytics Engine
// dataset (binding: WEB_EVENTS_AE), separate from pageviews. Every pageview
// query counts all rows in metricsDataset, so mixing event rows into it would
// inflate view and bounce numbers.

export const MAX_EVENT_NAME_LENGTH = 64;
export const MAX_EVENT_DATA_LENGTH = 1024;

// letters, digits, and a few separators: keeps names readable as dashboard keys
const EVENT_NAME_PATTERN = /^[\w.:\- ]+$/;

export interface EventDataPoint {
    siteId: string;
    eventName: string;
    host?: string;
    path?: string;
    eventData?: string; // JSON-encoded object of string properties
    country?: string;
    browserName?: string;
    deviceType?: string;
}

export function validateEventName(name: string | undefined): string | null {
    if (!name) return "Missing event name";
    if (name.length > MAX_EVENT_NAME_LENGTH) return "Event name too long";
    if (!EVENT_NAME_PATTERN.test(name)) return "Invalid event name";
    return null;
}

/**
 * Accepts the raw `ed` query param and returns a normalized JSON string of
 * a flat object with string values, or undefined if absent/invalid.
 */
export function normalizeEventData(
    raw: string | undefined,
): string | undefined {
    if (!raw || raw.length > MAX_EVENT_DATA_LENGTH) return undefined;

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return undefined;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return undefined;
    }

    // Keys are sorted so the same properties always encode to the same
    // string: the dashboard groups events by this exact string.
    const flat: Record<string, string> = {};
    const entries = Object.entries(parsed).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
    );
    for (const [key, value] of entries) {
        if (
            typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "boolean"
        ) {
            flat[key] = String(value);
        }
    }

    return Object.keys(flat).length ? JSON.stringify(flat) : undefined;
}

export function eventRequestHandler(
    request: Request,
    env: Env,
    extra: Record<string, string> = {}, // Cloudflare request properties
) {
    const params = new URL(request.url).searchParams;

    const siteId = params.get("sid");
    if (!siteId) {
        return eventResponse("Missing siteId", 400);
    }

    const eventName = params.get("en") ?? undefined;
    const nameError = validateEventName(eventName);
    if (nameError) {
        return eventResponse(nameError, 400);
    }

    const parsedUserAgent = new UAParser(
        request.headers.get("user-agent") || undefined,
    );
    const device = parsedUserAgent.getDevice();

    const data: EventDataPoint = {
        siteId,
        eventName: eventName as string,
        host: params.get("h") ?? undefined,
        path: params.get("p") ?? undefined,
        eventData: normalizeEventData(params.get("ed") ?? undefined),
        browserName: parsedUserAgent.getBrowser().name,
        // see: https://github.com/faisalman/ua-parser-js/issues/182
        deviceType: device.type === undefined ? "desktop" : device.type,
    };

    if (typeof extra?.country === "string") {
        data.country = extra.country;
    }

    writeEventDataPoint(env.WEB_EVENTS_AE, data);

    return eventResponse(null, 204);
}

function eventResponse(body: string | null, status: number) {
    return new Response(body, {
        status,
        headers: {
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-cache",
            Tk: "N", // not tracking
        },
    });
}

export function writeEventDataPoint(
    analyticsEngine: AnalyticsEngineDataset | undefined,
    data: EventDataPoint,
) {
    const datapoint = {
        indexes: [data.siteId],
        blobs: [
            data.siteId, // blob1
            data.eventName, // blob2
            data.host || "", // blob3
            data.path || "", // blob4
            data.eventData || "", // blob5
            data.country || "", // blob6
            data.browserName || "", // blob7
            data.deviceType || "", // blob8
        ],
        doubles: [1], // double1: event count
    };

    if (!analyticsEngine) {
        console.log("Can't save event: events dataset unavailable");
        console.dir(datapoint, { depth: null });
        return;
    }

    analyticsEngine.writeDataPoint(datapoint);
}
