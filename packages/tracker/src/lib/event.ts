import type { Client } from "./client";
import type { EventProps } from "../shared/types";
import { isLocalhostAddress, queryParamStringify } from "../shared/utils";

export const EVENT_ATTRIBUTE = "data-counterscale-event";
// Which interactions are tracked: space/comma separated
// "click focus blur submit reset".
// Defaults to "click" when missing or when it lists no valid trigger.
export const EVENT_ON_ATTRIBUTE = EVENT_ATTRIBUTE + "-on";
const EVENT_PROP_ATTRIBUTE_PREFIX = EVENT_ATTRIBUTE + "-";

type Trigger = "click" | "focus" | "blur" | "submit" | "reset";
const TRIGGERS: readonly Trigger[] = [
    "click",
    "focus",
    "blur",
    "submit",
    "reset",
];
// Triggers sent at most once per element per page; the rest fire every time.
const ONCE_PER_PAGE: ReadonlySet<Trigger> = new Set(["focus", "blur"]);

const REQUEST_TIMEOUT = 1000;

export type TrackEventOpts = {
    // Defaults to the current page's pathname.
    path?: string;
};

/**
 * Derives the /event endpoint from the configured /collect reporter URL.
 */
export function getEventUrl(reporterUrl: string): string {
    return reporterUrl.replace(/\/collect$/, "/event");
}

function serializeProps(props?: EventProps): string | undefined {
    if (!props) return undefined;
    const keys = Object.keys(props);
    return keys.length ? JSON.stringify(props) : undefined;
}

function sendEvent(url: string) {
    // sendBeacon survives page unload, which matters for clicks that navigate
    // away (links, form buttons). Fall back to XHR if it is unavailable or the
    // browser refuses to queue the beacon.
    if (
        typeof navigator !== "undefined" &&
        typeof navigator.sendBeacon === "function"
    ) {
        try {
            if (navigator.sendBeacon(url)) return;
        } catch {
            // fall through to XHR
        }
    }

    const xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.setRequestHeader("Content-Type", "text/plain");
    xhr.timeout = REQUEST_TIMEOUT;
    xhr.send();
}

export function trackEvent(
    client: Client,
    name: string,
    props?: EventProps,
    opts: TrackEventOpts = {},
) {
    if (!name) {
        return;
    }

    if (
        !client.reportOnLocalhost &&
        isLocalhostAddress(window.location.hostname)
    ) {
        return;
    }

    const params = {
        sid: client.siteId,
        en: name,
        h: window.location.protocol + "//" + window.location.hostname,
        p: opts.path || window.location.pathname || "/",
        ed: serializeProps(props),
    };

    sendEvent(getEventUrl(client.reporterUrl) + queryParamStringify(params));
}

/**
 * Reads `data-counterscale-event-<key>="value"` attributes into a props object.
 * Example: data-counterscale-event-plan="pro" -> { plan: "pro" }
 */
export function getPropsFromElement(el: Element): EventProps {
    const props: EventProps = {};
    for (const attr of Array.from(el.attributes)) {
        if (
            attr.name.startsWith(EVENT_PROP_ATTRIBUTE_PREFIX) &&
            attr.name !== EVENT_ON_ATTRIBUTE
        ) {
            const key = attr.name.slice(EVENT_PROP_ATTRIBUTE_PREFIX.length);
            if (key) props[key] = attr.value;
        }
    }
    return props;
}

function getTriggers(el: Element): Set<Trigger> {
    const raw = (el.getAttribute(EVENT_ON_ATTRIBUTE) || "").toLowerCase();
    const triggers = new Set(
        raw
            .split(/[\s,]+/)
            .filter((t): t is Trigger => TRIGGERS.includes(t as Trigger)),
    );
    return triggers.size ? triggers : new Set<Trigger>(["click"]);
}

/**
 * Whether a form field holds a value. Returns undefined for elements that are
 * not form fields. Only a boolean is ever reported, never the value itself.
 */
function isFilled(el: Element): boolean | undefined {
    if (el instanceof HTMLInputElement) {
        if (el.type === "checkbox" || el.type === "radio") return el.checked;
        return el.value !== "";
    }
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        return el.value !== "";
    }
    if (el instanceof HTMLElement && el.isContentEditable) {
        return (el.textContent || "").trim() !== "";
    }
    return undefined;
}

/**
 * Tracks interactions with elements (or descendants of elements) marked with
 * `data-counterscale-event="<name>"`. Untagged elements are ignored.
 *
 * `data-counterscale-event-on` picks the triggers (default "click"):
 * - click -> event "<name>"
 * - focus -> event "<name>:focus", sent once per element per page
 * - blur  -> event "<name>:blur", sent once per element per page, with a
 *            `filled` prop when the blurred element is a form field
 * - submit -> event "<name>:submit", sent on every form submission
 * - reset  -> event "<name>:reset", sent on every form reset
 *
 * @returns cleanup function that removes the listeners
 */
export function autoTrackClicks(client: Client) {
    // element -> trigger -> pathname it was last reported on
    const reported = new WeakMap<Element, Map<Trigger, string>>();

    const handle = (event: Event, trigger: Trigger) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        const tagged = target.closest(`[${EVENT_ATTRIBUTE}]`);
        if (!tagged) return;

        const name = tagged.getAttribute(EVENT_ATTRIBUTE);
        if (!name) return;

        if (!getTriggers(tagged).has(trigger)) return;

        const props = getPropsFromElement(tagged);

        if (trigger === "click") {
            trackEvent(client, name, props);
            return;
        }

        if (ONCE_PER_PAGE.has(trigger)) {
            const path = window.location.pathname;
            let seen = reported.get(tagged);
            if (!seen) {
                seen = new Map();
                reported.set(tagged, seen);
            }
            if (seen.get(trigger) === path) return;
            seen.set(trigger, path);
        }

        if (trigger === "blur") {
            const filled = isFilled(target) ?? isFilled(tagged);
            if (filled !== undefined) props.filled = filled;
        }

        trackEvent(client, `${name}:${trigger}`, props);
    };

    const onClick = (e: Event) => handle(e, "click");
    // focus/blur don't bubble; focusin/focusout do, so one document listener
    // covers every tagged element, including ones added later
    const onFocusIn = (e: Event) => handle(e, "focus");
    const onFocusOut = (e: Event) => handle(e, "blur");
    // submit/reset fire on the <form>; they bubble, so the form itself or a
    // tagged wrapper around it can carry the attribute
    const onSubmit = (e: Event) => handle(e, "submit");
    const onReset = (e: Event) => handle(e, "reset");

    // capture phase so handlers that call stopPropagation() don't hide events
    document.addEventListener("click", onClick, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("reset", onReset, true);

    return () => {
        document.removeEventListener("click", onClick, true);
        document.removeEventListener("focusin", onFocusIn, true);
        document.removeEventListener("focusout", onFocusOut, true);
        document.removeEventListener("submit", onSubmit, true);
        document.removeEventListener("reset", onReset, true);
    };
}
