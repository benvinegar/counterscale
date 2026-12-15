import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

import {
    autoTrackClicks,
    getEventUrl,
    getPropsFromElement,
    trackEvent,
} from "../event";
import type { Client } from "../client";

function makeClient(overrides: Partial<Client> = {}): Client {
    return {
        siteId: "test-site",
        reporterUrl: "https://counterscale.example/collect",
        reportOnLocalhost: true,
        ...overrides,
    } as Client;
}

function lastBeaconParams(beacon: ReturnType<typeof vi.fn>) {
    const url = beacon.mock.calls.at(-1)?.[0] as string;
    const [base, query] = url.split("?");
    return { base, params: new URLSearchParams(query) };
}

describe("event tracking", () => {
    let beacon: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        beacon = vi.fn().mockReturnValue(true);
        Object.defineProperty(navigator, "sendBeacon", {
            value: beacon,
            configurable: true,
            writable: true,
        });
    });

    afterEach(() => {
        document.body.innerHTML = "";
        vi.unstubAllGlobals();
    });

    test("getEventUrl replaces the trailing /collect segment only", () => {
        expect(getEventUrl("https://collect.example.com/collect")).toBe(
            "https://collect.example.com/event",
        );
    });

    test("trackEvent sends name, page and props via sendBeacon", () => {
        trackEvent(makeClient(), "signup", { plan: "pro", seats: 3 });

        expect(beacon).toHaveBeenCalledTimes(1);
        const { base, params } = lastBeaconParams(beacon);
        expect(base).toBe("https://counterscale.example/event");
        expect(params.get("sid")).toBe("test-site");
        expect(params.get("en")).toBe("signup");
        expect(params.get("p")).toBe(window.location.pathname);
        expect(JSON.parse(params.get("ed") as string)).toEqual({
            plan: "pro",
            seats: 3,
        });
    });

    test("trackEvent omits ed when there are no props, and honours opts.path", () => {
        trackEvent(makeClient(), "click", {}, { path: "/custom" });
        const { params } = lastBeaconParams(beacon);
        expect(params.has("ed")).toBe(false);
        expect(params.get("p")).toBe("/custom");
    });

    test("trackEvent falls back to XHR when sendBeacon refuses", () => {
        beacon.mockReturnValue(false);
        const open = vi.fn();
        const send = vi.fn();
        vi.stubGlobal(
            "XMLHttpRequest",
            class {
                open = open;
                send = send;
                setRequestHeader = vi.fn();
                timeout = 0;
            },
        );

        trackEvent(makeClient(), "click");

        expect(open).toHaveBeenCalledWith(
            "GET",
            expect.stringContaining("/event?"),
            true,
        );
        expect(send).toHaveBeenCalled();
    });

    test("trackEvent does nothing on localhost unless reportOnLocalhost", () => {
        // jsdom runs on localhost
        trackEvent(makeClient({ reportOnLocalhost: false }), "click");
        expect(beacon).not.toHaveBeenCalled();
    });

    test("getPropsFromElement reads data-counterscale-event-* attributes", () => {
        const el = document.createElement("button");
        el.setAttribute("data-counterscale-event", "buy");
        el.setAttribute("data-counterscale-event-plan", "pro");
        el.setAttribute("data-counterscale-event-position", "hero");
        el.setAttribute("data-other", "ignored");
        expect(getPropsFromElement(el)).toEqual({
            plan: "pro",
            position: "hero",
        });
    });

    test("autoTrackClicks reports clicks on tagged elements and their children", () => {
        document.body.innerHTML = `
            <a href="#" data-counterscale-event="cta" data-counterscale-event-where="hero">
                <span id="inner">Sign up</span>
            </a>
            <button id="untagged">Nope</button>
        `;
        const cleanup = autoTrackClicks(makeClient());

        document.getElementById("untagged")!.click();
        expect(beacon).not.toHaveBeenCalled();

        document.getElementById("inner")!.click();
        expect(beacon).toHaveBeenCalledTimes(1);
        const { params } = lastBeaconParams(beacon);
        expect(params.get("en")).toBe("cta");
        expect(JSON.parse(params.get("ed") as string)).toEqual({
            where: "hero",
        });

        cleanup();
        document.getElementById("inner")!.click();
        expect(beacon).toHaveBeenCalledTimes(1);
    });

    test("autoTrackClicks still sees clicks when propagation is stopped", () => {
        document.body.innerHTML = `<button id="b" data-counterscale-event="x">x</button>`;
        document
            .getElementById("b")!
            .addEventListener("click", (e) => e.stopPropagation());
        const cleanup = autoTrackClicks(makeClient());

        document.getElementById("b")!.click();
        expect(beacon).toHaveBeenCalledTimes(1);
        cleanup();
    });

    test("getPropsFromElement does not treat data-counterscale-event-on as a prop", () => {
        const el = document.createElement("input");
        el.setAttribute("data-counterscale-event", "email");
        el.setAttribute("data-counterscale-event-on", "focus blur");
        el.setAttribute("data-counterscale-event-form", "signup");
        expect(getPropsFromElement(el)).toEqual({ form: "signup" });
    });

    describe("focus/blur triggers", () => {
        function focus(el: HTMLElement) {
            el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        }
        function blur(el: HTMLElement) {
            el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        }
        function sentNames() {
            return beacon.mock.calls.map((c) =>
                new URLSearchParams((c[0] as string).split("?")[1]).get("en"),
            );
        }

        test("untagged-trigger elements ignore focus/blur (default is click only)", () => {
            document.body.innerHTML = `<input id="i" data-counterscale-event="email">`;
            const cleanup = autoTrackClicks(makeClient());
            const input = document.getElementById("i")!;

            focus(input);
            blur(input);
            expect(beacon).not.toHaveBeenCalled();

            input.click();
            expect(sentNames()).toEqual(["email"]);
            cleanup();
        });

        test("data-counterscale-event-on selects triggers and suffixes the name", () => {
            document.body.innerHTML = `
                <input id="i" data-counterscale-event="email"
                       data-counterscale-event-on="focus blur"
                       data-counterscale-event-form="signup">`;
            const cleanup = autoTrackClicks(makeClient());
            const input = document.getElementById("i")!;

            input.click(); // click not listed -> ignored
            focus(input);
            blur(input);

            expect(sentNames()).toEqual(["email:focus", "email:blur"]);
            const { params } = lastBeaconParams(beacon);
            expect(JSON.parse(params.get("ed") as string)).toEqual({
                form: "signup",
                filled: false,
            });
            cleanup();
        });

        test("accepts commas, mixed case and click alongside focus", () => {
            document.body.innerHTML = `
                <input id="i" data-counterscale-event="email"
                       data-counterscale-event-on="Click, FOCUS">`;
            const cleanup = autoTrackClicks(makeClient());
            const input = document.getElementById("i")!;

            focus(input);
            input.click();
            blur(input);

            expect(sentNames()).toEqual(["email:focus", "email"]);
            cleanup();
        });

        test("falls back to click when the trigger list has no valid values", () => {
            document.body.innerHTML = `
                <button id="b" data-counterscale-event="x"
                        data-counterscale-event-on="hover">x</button>`;
            const cleanup = autoTrackClicks(makeClient());
            const button = document.getElementById("b")!;

            focus(button);
            button.click();
            expect(sentNames()).toEqual(["x"]);
            cleanup();
        });

        test("blur reports filled state for text, checkbox and select fields", () => {
            document.body.innerHTML = `
                <input id="t" data-counterscale-event="t" data-counterscale-event-on="blur">
                <input id="c" type="checkbox" data-counterscale-event="c" data-counterscale-event-on="blur">
                <select id="s" data-counterscale-event="s" data-counterscale-event-on="blur">
                    <option value="">--</option><option value="a">A</option>
                </select>`;
            const cleanup = autoTrackClicks(makeClient());
            const text = document.getElementById("t") as HTMLInputElement;
            const check = document.getElementById("c") as HTMLInputElement;
            const select = document.getElementById("s") as HTMLSelectElement;

            text.value = "me@example.com";
            check.checked = false;
            select.value = "a";
            blur(text);
            blur(check);
            blur(select);

            const filled = beacon.mock.calls.map(
                (c) =>
                    JSON.parse(
                        new URLSearchParams(
                            (c[0] as string).split("?")[1],
                        ).get("ed") as string,
                    ).filled,
            );
            expect(filled).toEqual([true, false, true]);
            cleanup();
        });

        test("blur on a tagged wrapper reports the focused field's filled state", () => {
            document.body.innerHTML = `
                <div data-counterscale-event="address" data-counterscale-event-on="blur">
                    <input id="street">
                </div>
                <div data-counterscale-event="wrap" data-counterscale-event-on="blur">
                    <button id="btn">b</button>
                </div>`;
            const cleanup = autoTrackClicks(makeClient());
            const street = document.getElementById("street") as HTMLInputElement;
            street.value = "Main St";

            blur(street);
            expect(sentNames()).toEqual(["address:blur"]);
            expect(
                JSON.parse(lastBeaconParams(beacon).params.get("ed") as string),
            ).toEqual({ filled: true });

            // non-field targets get no filled prop
            blur(document.getElementById("btn")!);
            expect(lastBeaconParams(beacon).params.has("ed")).toBe(false);
            cleanup();
        });

        test("focus and blur are each sent once per element per page", () => {
            document.body.innerHTML = `
                <input id="a" data-counterscale-event="a" data-counterscale-event-on="focus blur">
                <input id="b" data-counterscale-event="b" data-counterscale-event-on="focus blur">`;
            const cleanup = autoTrackClicks(makeClient());
            const a = document.getElementById("a")!;
            const b = document.getElementById("b")!;

            focus(a);
            blur(a);
            focus(b);
            blur(b);
            focus(a);
            blur(a);

            expect(sentNames()).toEqual([
                "a:focus",
                "a:blur",
                "b:focus",
                "b:blur",
            ]);

            // a new page (SPA navigation) resets the dedupe
            window.history.pushState({}, "", "/next-page");
            focus(a);
            expect(sentNames().at(-1)).toBe("a:focus");
            window.history.pushState({}, "", "/");
            cleanup();
        });

        test("cleanup removes the focus listeners", () => {
            document.body.innerHTML = `<input id="i" data-counterscale-event="e" data-counterscale-event-on="focus">`;
            const cleanup = autoTrackClicks(makeClient());
            cleanup();
            focus(document.getElementById("i")!);
            expect(beacon).not.toHaveBeenCalled();
        });
    });

    describe("submit/reset triggers", () => {
        function sentNames() {
            return beacon.mock.calls.map((c) =>
                new URLSearchParams((c[0] as string).split("?")[1]).get("en"),
            );
        }
        function submit(form: HTMLFormElement) {
            form.dispatchEvent(
                new Event("submit", { bubbles: true, cancelable: true }),
            );
        }
        function reset(form: HTMLFormElement) {
            form.dispatchEvent(
                new Event("reset", { bubbles: true, cancelable: true }),
            );
        }

        test("forms without submit/reset in the trigger list are ignored", () => {
            document.body.innerHTML = `<form id="f" data-counterscale-event="signup"></form>`;
            const cleanup = autoTrackClicks(makeClient());
            const form = document.getElementById("f") as HTMLFormElement;

            submit(form);
            reset(form);
            expect(beacon).not.toHaveBeenCalled();
            cleanup();
        });

        test("submit and reset are suffixed and sent every time with props", () => {
            document.body.innerHTML = `
                <form id="f" data-counterscale-event="signup"
                      data-counterscale-event-on="submit reset"
                      data-counterscale-event-plan="pro">
                    <button id="go" type="button">go</button>
                </form>`;
            const cleanup = autoTrackClicks(makeClient());
            const form = document.getElementById("f") as HTMLFormElement;

            document.getElementById("go")!.click(); // click not listed
            submit(form);
            reset(form);
            submit(form);

            expect(sentNames()).toEqual([
                "signup:submit",
                "signup:reset",
                "signup:submit",
            ]);
            expect(
                JSON.parse(lastBeaconParams(beacon).params.get("ed") as string),
            ).toEqual({ plan: "pro" });
            cleanup();
        });

        test("a tagged wrapper around the form receives submit", () => {
            document.body.innerHTML = `
                <section data-counterscale-event="checkout" data-counterscale-event-on="submit">
                    <form id="f"></form>
                </section>`;
            const cleanup = autoTrackClicks(makeClient());
            submit(document.getElementById("f") as HTMLFormElement);
            expect(sentNames()).toEqual(["checkout:submit"]);
            cleanup();
        });

        test("submit is tracked even if a page handler stops propagation", () => {
            document.body.innerHTML = `
                <form id="f" data-counterscale-event="s" data-counterscale-event-on="submit"></form>`;
            const form = document.getElementById("f") as HTMLFormElement;
            form.addEventListener("submit", (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            const cleanup = autoTrackClicks(makeClient());
            submit(form);
            expect(sentNames()).toEqual(["s:submit"]);
            cleanup();
        });

        test("cleanup removes the submit/reset listeners", () => {
            document.body.innerHTML = `
                <form id="f" data-counterscale-event="s" data-counterscale-event-on="submit reset"></form>`;
            const cleanup = autoTrackClicks(makeClient());
            cleanup();
            const form = document.getElementById("f") as HTMLFormElement;
            submit(form);
            reset(form);
            expect(beacon).not.toHaveBeenCalled();
        });
    });
});
