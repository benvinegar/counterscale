import { describe, expect, test, vi } from "vitest";
import type { AnalyticsEngineDataset } from "@cloudflare/workers-types";

import {
    eventRequestHandler,
    normalizeEventData,
    validateEventName,
    writeEventDataPoint,
    MAX_EVENT_DATA_LENGTH,
} from "../events";

const CHROME_UA =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/51.0.2704.103 Safari/537.36";

function makeEnv() {
    return {
        WEB_COUNTER_AE: {
            writeDataPoint: vi.fn(),
        } as unknown as AnalyticsEngineDataset,
        WEB_EVENTS_AE: {
            writeDataPoint: vi.fn(),
        } as unknown as AnalyticsEngineDataset,
    } as unknown as Env;
}

function makeRequest(params: Record<string, string>, method = "GET") {
    return new Request(
        "https://counterscale.example/event?" +
            new URLSearchParams(params).toString(),
        { method, headers: { "user-agent": CHROME_UA } },
    );
}

describe("eventRequestHandler", () => {
    test("writes an event to the events dataset only", async () => {
        const env = makeEnv();
        const response = eventRequestHandler(
            makeRequest({
                sid: "example",
                en: "signup_click",
                h: "example.com",
                p: "/pricing",
                ed: JSON.stringify({ plan: "pro", position: 2 }),
            }),
            env,
            { country: "US" },
        );

        expect(response.status).toBe(204);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect(env.WEB_COUNTER_AE.writeDataPoint).not.toHaveBeenCalled();
        expect(env.WEB_EVENTS_AE.writeDataPoint).toHaveBeenCalledWith({
            indexes: ["example"],
            blobs: [
                "example",
                "signup_click",
                "example.com",
                "/pricing",
                '{"plan":"pro","position":"2"}',
                "US",
                "Chrome",
                "desktop",
            ],
            doubles: [1],
        });
    });

    test("accepts POST (navigator.sendBeacon)", () => {
        const env = makeEnv();
        const response = eventRequestHandler(
            makeRequest({ sid: "example", en: "click" }, "POST"),
            env,
        );
        expect(response.status).toBe(204);
        expect(env.WEB_EVENTS_AE.writeDataPoint).toHaveBeenCalledTimes(1);
    });

    test("returns 400 when siteId is missing", () => {
        const env = makeEnv();
        const response = eventRequestHandler(makeRequest({ en: "click" }), env);
        expect(response.status).toBe(400);
        expect(env.WEB_EVENTS_AE.writeDataPoint).not.toHaveBeenCalled();
    });

    test("returns 400 when event name is missing or invalid", () => {
        const env = makeEnv();
        expect(
            eventRequestHandler(makeRequest({ sid: "example" }), env).status,
        ).toBe(400);
        expect(
            eventRequestHandler(
                makeRequest({ sid: "example", en: "<script>" }),
                env,
            ).status,
        ).toBe(400);
        expect(env.WEB_EVENTS_AE.writeDataPoint).not.toHaveBeenCalled();
    });

    test("drops invalid event data but still records the event", () => {
        const env = makeEnv();
        eventRequestHandler(
            makeRequest({ sid: "example", en: "click", ed: "not json" }),
            env,
        );
        const call = vi.mocked(env.WEB_EVENTS_AE.writeDataPoint).mock
            .calls[0][0];
        expect(call?.blobs?.[4]).toBe("");
    });
});

describe("validateEventName", () => {
    test.each(["click", "signup_click", "nav:pricing", "cta-hero", "a.b c"])(
        "accepts %s",
        (name) => expect(validateEventName(name)).toBeNull(),
    );

    test("rejects empty, too long and unsafe names", () => {
        expect(validateEventName(undefined)).not.toBeNull();
        expect(validateEventName("")).not.toBeNull();
        expect(validateEventName("a".repeat(65))).not.toBeNull();
        expect(validateEventName("a/b")).not.toBeNull();
        expect(validateEventName('a"b')).not.toBeNull();
    });
});

describe("normalizeEventData", () => {
    test("flattens to string values and drops nested values", () => {
        expect(
            normalizeEventData(
                JSON.stringify({ a: "x", b: 1, c: true, d: { e: 1 }, f: null }),
            ),
        ).toBe('{"a":"x","b":"1","c":"true"}');
    });

    test("sorts keys so equal properties encode identically", () => {
        expect(normalizeEventData('{"platform":"mac","app":"x"}')).toBe(
            '{"app":"x","platform":"mac"}',
        );
    });

    test("returns undefined for non-objects, empty objects and oversized input", () => {
        expect(normalizeEventData(undefined)).toBeUndefined();
        expect(normalizeEventData("[1,2]")).toBeUndefined();
        expect(normalizeEventData('"str"')).toBeUndefined();
        expect(normalizeEventData("{}")).toBeUndefined();
        expect(
            normalizeEventData(
                JSON.stringify({ a: "x".repeat(MAX_EVENT_DATA_LENGTH) }),
            ),
        ).toBeUndefined();
    });
});

describe("writeEventDataPoint", () => {
    test("is a no-op when the dataset binding is missing", () => {
        const log = vi.spyOn(console, "log").mockImplementation(() => {});
        const dir = vi.spyOn(console, "dir").mockImplementation(() => {});
        expect(() =>
            writeEventDataPoint(undefined, { siteId: "s", eventName: "e" }),
        ).not.toThrow();
        log.mockRestore();
        dir.mockRestore();
    });
});
