// @vitest-environment jsdom
import {
    vi,
    test,
    describe,
    beforeEach,
    afterEach,
    expect,
    Mock,
} from "vitest";
import "vitest-dom/extend-expect";

import { createFetchResponse, getDefaultContext } from "./testutils";
import { loader } from "../resources.events";

vi.mock("~/lib/auth", () => ({
    requireAuth: vi.fn(),
}));

describe("Resources/Events route", () => {
    let fetch: Mock;

    beforeEach(() => {
        fetch = global.fetch = vi.fn();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("loader", () => {
        test("returns event counts from the events dataset", async () => {
            fetch.mockResolvedValueOnce(
                createFetchResponse({
                    data: [
                        { eventName: "signup_click", count: "12" },
                        { eventName: "download", count: "3" },
                    ],
                }),
            );

            const response = await loader({
                ...getDefaultContext(),
                // @ts-expect-error we don't need to provide all the properties of the request object
                request: {
                    url: "http://localhost:3000/resources/events?site=example&path=%2Fpricing&referrer=google.com",
                },
            });

            expect(fetch).toHaveBeenCalledTimes(1);
            const query = fetch.mock.calls[0][1].body as string;
            expect(query).toContain("FROM eventsDataset");
            expect(query).toContain("blob1 = 'example'");
            // path filter is applied, referrer is ignored (events don't record it)
            expect(query).toContain("blob4 = '/pricing'");
            expect(query).not.toContain("google.com");

            expect(await response).toEqual({
                countsByProperty: [
                    ["signup_click", 12],
                    ["download", 3],
                ],
                page: 1,
            });
        });

        test("slices results for the requested page", async () => {
            fetch.mockResolvedValueOnce(
                createFetchResponse({
                    data: Array.from({ length: 12 }, (_, i) => ({
                        eventName: `event_${i}`,
                        count: String(100 - i),
                    })),
                }),
            );

            const response = await loader({
                ...getDefaultContext(),
                // @ts-expect-error we don't need to provide all the properties of the request object
                request: {
                    url: "http://localhost:3000/resources/events?site=example&page=2",
                },
            });

            const query = fetch.mock.calls[0][1].body as string;
            expect(query).toContain("LIMIT 20");
            expect(await response).toEqual({
                countsByProperty: [
                    ["event_10", 90],
                    ["event_11", 89],
                ],
                page: 2,
            });
        });
    });

    describe("getEventCount", () => {
        test("sums events for the site from the events dataset", async () => {
            fetch.mockResolvedValueOnce(
                createFetchResponse({ data: [{ count: "17" }] }),
            );
            const { analyticsEngine } = getDefaultContext().context;

            const count = await analyticsEngine.getEventCount(
                "example",
                "7d",
                "UTC",
                { path: "/pricing", utmSource: "ignored" },
            );

            expect(count).toBe(17);
            const query = fetch.mock.calls[0][1].body as string;
            expect(query).toContain("FROM eventsDataset");
            expect(query).toContain("blob1 = 'example'");
            expect(query).toContain("blob4 = '/pricing'");
            expect(query).not.toContain("ignored");
        });

        test("returns 0 when there are no events", async () => {
            fetch.mockResolvedValueOnce(createFetchResponse({ data: [] }));
            const { analyticsEngine } = getDefaultContext().context;
            expect(await analyticsEngine.getEventCount("example", "7d")).toBe(
                0,
            );
        });
    });
});
