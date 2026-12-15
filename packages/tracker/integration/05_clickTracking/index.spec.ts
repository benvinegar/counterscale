import { test, expect, type Request } from "@playwright/test";

const PAGE = "http://localhost:3004/05_clickTracking/";

function eventParams(request: Request) {
    return new URLSearchParams(request.url().split("?")[1]);
}

test("tracks clicks on tagged elements (including children)", async ({
    page,
}) => {
    await page.goto(PAGE);
    // wait for the tracker to initialize
    await page.waitForRequest((r) => r.url().includes("/collect"));

    const eventRequest = page.waitForRequest((r) =>
        r.url().includes("/event"),
    );
    await page.click("#cta-label");
    const request = await eventRequest;

    expect(request.method()).toBe("POST"); // navigator.sendBeacon
    const params = eventParams(request);
    expect(params.get("sid")).toBe("your-unique-site-id");
    expect(params.get("en")).toBe("signup_click");
    expect(params.get("p")).toBe("/05_clickTracking/");
    expect(JSON.parse(params.get("ed") as string)).toEqual({ plan: "pro" });
});

test("ignores clicks on untagged elements", async ({ page }) => {
    await page.goto(PAGE);
    await page.waitForRequest((r) => r.url().includes("/collect"));

    let sawEvent = false;
    page.on("request", (r) => {
        if (r.url().includes("/event")) sawEvent = true;
    });
    await page.click("#untagged");
    await page.waitForTimeout(300);
    expect(sawEvent).toBe(false);
});

test("window.counterscale.trackEvent sends a manual event", async ({
    page,
}) => {
    await page.goto(PAGE);
    await page.waitForRequest((r) => r.url().includes("/collect"));

    const eventRequest = page.waitForRequest((r) =>
        r.url().includes("/event"),
    );
    await page.click("#manual");
    const params = eventParams(await eventRequest);
    expect(params.get("en")).toBe("manual_event");
    expect(JSON.parse(params.get("ed") as string)).toEqual({ source: "api" });
});

test("tracks focus and blur on inputs tagged with data-counterscale-event-on", async ({
    page,
}) => {
    await page.goto(PAGE);
    await page.waitForRequest((r) => r.url().includes("/collect"));

    const focusRequest = page.waitForRequest(
        (r) => r.url().includes("/event") && r.url().includes("email_field%3Afocus"),
    );
    await page.click("#email");
    const focusParams = eventParams(await focusRequest);
    expect(focusParams.get("en")).toBe("email_field:focus");
    expect(JSON.parse(focusParams.get("ed") as string)).toEqual({
        form: "signup",
    });

    await page.keyboard.type("me@example.com");
    const blurRequest = page.waitForRequest(
        (r) => r.url().includes("/event") && r.url().includes("email_field%3Ablur"),
    );
    await page.click("#other");
    const blurParams = eventParams(await blurRequest);
    expect(blurParams.get("en")).toBe("email_field:blur");
    expect(JSON.parse(blurParams.get("ed") as string)).toEqual({
        form: "signup",
        filled: true,
    });
});

test("tracks submit and reset on forms tagged with data-counterscale-event-on", async ({
    page,
}) => {
    await page.goto(PAGE);
    await page.waitForRequest((r) => r.url().includes("/collect"));

    const submitRequest = page.waitForRequest(
        (r) => r.url().includes("/event") && r.url().includes("newsletter%3Asubmit"),
    );
    await page.click("#newsletter-submit");
    expect(eventParams(await submitRequest).get("en")).toBe("newsletter:submit");

    const resetRequest = page.waitForRequest(
        (r) => r.url().includes("/event") && r.url().includes("newsletter%3Areset"),
    );
    await page.click("#newsletter-reset");
    expect(eventParams(await resetRequest).get("en")).toBe("newsletter:reset");
});
