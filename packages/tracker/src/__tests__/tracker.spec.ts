import { afterEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    init: vi.fn(),
    trackEvent: vi.fn(),
}));

vi.mock("../index", () => ({
    init: mocks.init,
    trackEvent: mocks.trackEvent,
}));

describe("tracker loader", () => {
    afterEach(() => {
        document.body.innerHTML = "";
        mocks.init.mockReset();
        // @ts-expect-error reset the global between tests
        delete window.counterscale;
        vi.resetModules();
    });

    test.each([
        {
            name: "default filename",
            scriptUrl: "https://example.com/tracker.js",
            reporterUrl: "https://example.com/collect",
        },
        {
            name: "custom filename",
            scriptUrl: "https://example.com/analytics.js",
            reporterUrl: "https://example.com/collect",
        },
        {
            name: "deployment subpath",
            scriptUrl: "https://example.com/apps/counterscale/custom.js",
            reporterUrl: "https://example.com/apps/counterscale/collect",
        },
        {
            name: "query and hash components",
            scriptUrl:
                "https://example.com/apps/counterscale/custom.js?v=123#loader",
            reporterUrl: "https://example.com/apps/counterscale/collect",
        },
    ])(
        "derives the collect endpoint for $name",
        async ({ scriptUrl, reporterUrl }) => {
            document.body.innerHTML = `<script id="counterscale-script" data-site-id="test-site" src="${scriptUrl}"></script>`;

            await import("../tracker");

            expect(mocks.init).toHaveBeenCalledOnce();
            expect(mocks.init).toHaveBeenCalledWith({
                siteId: "test-site",
                reportOnLocalhost: false,
                reporterUrl,
                autoTrackPageviews: true,
                autoTrackClicks: true,
            });
        },
    );

    test("disables click tracking with data-track-clicks=false", async () => {
        document.body.innerHTML = `<script id="counterscale-script" data-site-id="test-site" data-track-clicks="false" src="https://example.com/tracker.js"></script>`;

        await import("../tracker");

        expect(mocks.init).toHaveBeenCalledWith(
            expect.objectContaining({ autoTrackClicks: false }),
        );
    });

    test("exposes trackEvent on window.counterscale", async () => {
        document.body.innerHTML = `<script id="counterscale-script" data-site-id="test-site" src="https://example.com/tracker.js"></script>`;

        await import("../tracker");

        expect(window.counterscale.trackEvent).toBe(mocks.trackEvent);
    });
});
