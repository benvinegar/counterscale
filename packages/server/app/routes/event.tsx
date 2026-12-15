import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { eventRequestHandler } from "~/analytics/events";

// /event endpoint for custom events (e.g. clicks).
// GET is the XHR fallback; POST is what navigator.sendBeacon sends. Both
// carry their parameters in the query string.

export async function loader({ request, context }: LoaderFunctionArgs) {
    return eventRequestHandler(
        request,
        context.cloudflare.env,
        context.cloudflare.cf,
    );
}

export async function action({ request, context }: ActionFunctionArgs) {
    return eventRequestHandler(
        request,
        context.cloudflare.env,
        context.cloudflare.cf,
    );
}
